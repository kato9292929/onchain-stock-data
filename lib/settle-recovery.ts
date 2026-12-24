// When the facilitator's settle fails, did the money move anyway? (the owner's work order of 2026-12-25, C2)
//
// @x402 drops the body on any failed settle, and until now the route answered 503 "Nothing was charged". That is
// not always true: CDP can send the transaction and then fail (a timeout, an unreadable receipt), and the buyer's
// signed payment lands on chain. Before answering, the chain is read for THIS payment:
//
//   paid       the signed payment is on chain, exactly the price to payTo        → the body is delivered
//   not_paid   it is not on chain and can no longer get there                    → 503 "Nothing was charged"
//   unknown    not on chain yet, but still could (or the chain could not be read) → 503 payment_checking: the
//              body is kept, and a refetch (X-Payment-Refetch + X-Refetch-Signature) resolves it later
//
// EVM (EIP-3009, Base and Polygon): the token's authorizationState(from, nonce) says whether the authorization was
// used or cancelled. Used → the AuthorizationUsed(from, nonce) log names the transaction, which must move exactly
// the price from `from` to payTo. Unused after validBefore → it can never be used. A cancelled one never moves money.
// Solana: the buyer's signed transaction is searched among the paying wallet's latest transactions (its signature is
// in the payment header). Not there and its blockhash expired → it can never land.

import {
  decodePaymentHeader,
  getEvmAuthorization,
  isEvmNetwork,
  normalizeNetwork,
  solanaPayerSignatures,
  type PaymentRequirement,
} from "@x402jp/delivery-receipt-seller";
import { getBase64Encoder, getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { encodeFunctionData } from "viem";
import { evmRpcUrl, verifyEvmSettlement, AUTHORIZATION_USED_TOPIC } from "./evm-confirm";
import { readSettlement, solanaRpcUrl } from "./solana-confirm";

export interface EvmPending {
  kind: "evm";
  network: string;
  asset: string;
  payTo: string;
  amount: string;
  /** The signed authorization's payer (lowercase) and nonce. */
  from: string;
  nonce: string;
  /** Unix seconds: after this the authorization can no longer be used. */
  valid_before: number;
  /** A transaction the facilitator named, if any. */
  tx?: string;
  /** Unix seconds: when the settle failed. */
  created_at: number;
}

export interface SolanaPending {
  kind: "solana";
  network: string;
  asset: string;
  payTo: string;
  amount: string;
  /** The paying wallet and its signature in the signed transaction. */
  buyer: string;
  buyer_signature: string;
  blockhash: string;
  tx?: string;
  created_at: number;
}

export type Pending = EvmPending | SolanaPending;

export type Landing = { status: "paid"; tx: string; payer: string } | { status: "not_paid"; detail: string } | { status: "unknown"; detail: string };

/** How long after validBefore an unused authorization is taken as never landing (block time, clock skew). */
const EVM_EXPIRY_MARGIN_S = 60;
/** Blocks searched for AuthorizationUsed (Base and Polygon: ~2 s a block, so ~30 minutes). */
const EVM_LOG_BLOCKS = 900;
const SOLANA_SEARCH_LIMIT = 25;
/** The buyer's transactions older than this before the failure cannot be the payment (it was signed just before). */
const SOLANA_LOOKBACK_S = 180;
/** The whole chain read, at most (a paid request has already spent verify, the handler and a settle). */
export const LANDING_DEADLINE_MS = 15_000;
/** An authorization valid for longer than this after the failure is not kept for a refetch (F5). */
export const MAX_PENDING_VALIDITY_S = 900;
const AUTHORIZATION_CANCELED_TOPIC = "0x1cdd46ff242716cdaa72d159d339a485b3438398348d68f09d7c8c0a59353d81";

/** The payment a claim is for (lib/payment-claims): (from, nonce) on EVM, the buyer's signature on Solana. */
export const paymentKeyOf = (p: Pending) => (p.kind === "evm" ? `${p.from}:${p.nonce}` : p.buyer_signature);

/** What a failed settle of this payment header was for, or null when it cannot be told. */
export function pendingFrom(paymentHeader: string | null, requirement: PaymentRequirement, settleTx?: string, nowS = Math.floor(Date.now() / 1000)): Pending | null {
  const p = decodePaymentHeader(paymentHeader);
  if (!p) return null;
  const network = normalizeNetwork(requirement.network);
  const base = { network, asset: requirement.asset, payTo: requirement.payTo, amount: requirement.amount, created_at: nowS };
  if (isEvmNetwork(network)) {
    const a = getEvmAuthorization(p)?.authorization;
    if (!a || !/^0x[0-9a-fA-F]{64}$/.test(a.nonce) || !/^0x[0-9a-fA-F]{40}$/.test(a.from)) return null;
    const vb = Number(a.validBefore);
    if (!Number.isFinite(vb)) return null;
    const tx = settleTx && /^0x[0-9a-fA-F]{64}$/.test(settleTx) ? settleTx : undefined;
    return { kind: "evm", ...base, from: a.from.toLowerCase(), nonce: a.nonce.toLowerCase(), valid_before: vb, ...(tx ? { tx } : {}) };
  }
  const sig = solanaPayerSignatures(p)[0];
  if (!sig) return null;
  try {
    const txB64 = (p.payload as { transaction?: string })?.transaction ?? "";
    const decoded = getTransactionDecoder().decode(getBase64Encoder().encode(txB64));
    const message = getCompiledTransactionMessageDecoder().decode(decoded.messageBytes);
    const buyer = Object.entries(decoded.signatures).find(([, s]) => s && !s.every((b) => b === 0))?.[0];
    const blockhash = (message as { lifetimeToken?: string }).lifetimeToken;
    if (!buyer || !blockhash) return null;
    return { kind: "solana", ...base, buyer, buyer_signature: sig, blockhash, ...(settleTx ? { tx: settleTx } : {}) };
  } catch {
    return null;
  }
}

type Rpc = (url: string, method: string, params: unknown[]) => Promise<unknown>;

export const jsonRpc =
  (fetchImpl: typeof fetch = fetch): Rpc =>
  async (url, method, params) => {
    const r = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`rpc HTTP ${r.status}`);
    const j = (await r.json()) as { result?: unknown; error?: unknown };
    if (j.error) throw new Error(`rpc error ${JSON.stringify(j.error)}`);
    return j.result ?? null;
  };

export interface LandingDeps {
  rpc: Rpc;
  nowS: () => number;
  rpcUrl: (network: string) => string;
  /** Reads one EVM transaction against the payment (lib/evm-confirm). */
  evmTx: (tx: string, p: EvmPending) => Promise<"ok" | "failed" | "mismatch" | "unverified">;
}

export const defaultLandingDeps = (): LandingDeps => ({
  rpc: jsonRpc(),
  nowS: () => Math.floor(Date.now() / 1000),
  rpcUrl: (network) => (isEvmNetwork(network) ? evmRpcUrl(network) : solanaRpcUrl(network)),
  evmTx: async (tx, p) =>
    (await verifyEvmSettlement(tx, { payTo: p.payTo, asset: p.asset, amount: p.amount, from: p.from, nonce: p.nonce }, { rpcUrl: evmRpcUrl(p.network), attempts: 2 })).status,
});

const AUTH_STATE_ABI = [
  { type: "function", name: "authorizationState", stateMutability: "view", inputs: [{ type: "address" }, { type: "bytes32" }], outputs: [{ type: "bool" }] },
] as const;

export async function evmLanding(p: EvmPending, deps: LandingDeps): Promise<Landing> {
  const url = deps.rpcUrl(p.network);
  try {
    if (p.tx && (await deps.evmTx(p.tx, p)) === "ok") return { status: "paid", tx: p.tx, payer: p.from };
    const data = encodeFunctionData({ abi: AUTH_STATE_ABI, functionName: "authorizationState", args: [p.from as `0x${string}`, p.nonce as `0x${string}`] });
    const state = String(await deps.rpc(url, "eth_call", [{ to: p.asset, data }, "latest"]));
    const used = /^0x0*1$/.test(state);
    if (!used) {
      return deps.nowS() > p.valid_before + EVM_EXPIRY_MARGIN_S
        ? { status: "not_paid", detail: "the authorization expired unused" }
        : { status: "unknown", detail: `the authorization is unused and valid until ${p.valid_before}` };
    }
    const latest = Number(BigInt(String(await deps.rpc(url, "eth_blockNumber", []))));
    const pad = `0x${p.from.slice(2).padStart(64, "0")}`;
    const logs = (await deps.rpc(url, "eth_getLogs", [
      { address: p.asset, fromBlock: `0x${Math.max(0, latest - EVM_LOG_BLOCKS).toString(16)}`, toBlock: "latest", topics: [AUTHORIZATION_USED_TOPIC, pad, p.nonce] },
    ])) as { transactionHash?: string }[] | null;
    const tx = logs?.find((l) => typeof l.transactionHash === "string")?.transactionHash;
    if (!tx) {
      // Used with no AuthorizationUsed log in range: "cancelled" only when the AuthorizationCanceled log says so
      // (a cancelled one moves nothing). Otherwise the log may be out of range or not served: not known.
      const cancelled = (await deps.rpc(url, "eth_getLogs", [
        { address: p.asset, fromBlock: `0x${Math.max(0, latest - EVM_LOG_BLOCKS).toString(16)}`, toBlock: "latest", topics: [AUTHORIZATION_CANCELED_TOPIC, pad, p.nonce] },
      ])) as unknown[] | null;
      return cancelled?.length ? { status: "not_paid", detail: "the authorization was cancelled" } : { status: "unknown", detail: "the authorization is used but its transaction was not found" };
    }
    const r = await deps.evmTx(tx, p);
    return r === "ok" ? { status: "paid", tx, payer: p.from } : { status: "unknown", detail: `transaction ${tx} spends the authorization but reads ${r}` };
  } catch (e) {
    return { status: "unknown", detail: `chain not readable: ${e instanceof Error ? e.message : e}` };
  }
}

type SolTx = Parameters<typeof readSettlement>[0] & { transaction?: { signatures?: string[] } };

export async function solanaLanding(p: SolanaPending, deps: LandingDeps): Promise<Landing> {
  const url = deps.rpcUrl(p.network);
  const getTx = async (sig: string) =>
    (await deps.rpc(url, "getTransaction", [sig, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }])) as SolTx | null;
  const judge = (sig: string, tx: SolTx): Landing => {
    const r = readSettlement(tx, p);
    if (r.status === "ok") return { status: "paid", tx: sig, payer: p.buyer };
    // Only a transaction that errored moved nothing (and cannot run again). A successful one whose balances do not
    // read as the price is not known: money may have moved.
    if (r.status === "failed") return { status: "not_paid", detail: `the signed transaction failed: ${r.detail}` };
    return { status: "unknown", detail: r.detail };
  };
  try {
    if (p.tx) {
      const tx = await getTx(p.tx);
      if (tx?.transaction?.signatures?.includes(p.buyer_signature)) return judge(p.tx, tx);
    }
    // Asked before the search, so a transaction that lands in between is still found by the search.
    const valid = (await deps.rpc(url, "isBlockhashValid", [p.blockhash, { commitment: "processed" }])) as { value?: boolean } | null;
    const recent = ((await deps.rpc(url, "getSignaturesForAddress", [p.buyer, { limit: SOLANA_SEARCH_LIMIT, commitment: "confirmed" }])) ?? []) as { signature: string; blockTime?: number | null }[];
    const since = p.created_at - SOLANA_LOOKBACK_S;
    for (const { signature, blockTime } of recent) {
      if (typeof blockTime === "number" && blockTime < since) continue;
      const tx = await getTx(signature);
      if (tx?.transaction?.signatures?.includes(p.buyer_signature)) return judge(signature, tx);
    }
    // "Not on chain" only when the search reached back past the payment (a busy wallet may need more pages).
    const oldest = recent[recent.length - 1]?.blockTime;
    const covered = recent.length < SOLANA_SEARCH_LIMIT || (typeof oldest === "number" && oldest < since);
    if (valid?.value === false && covered) return { status: "not_paid", detail: "the signed transaction's blockhash expired and it is not on chain" };
    return { status: "unknown", detail: covered ? "the signed transaction is not on chain yet and could still land" : "the wallet's history did not reach back to the payment" };
  } catch (e) {
    return { status: "unknown", detail: `chain not readable: ${e instanceof Error ? e.message : e}` };
  }
}

/** Whether a payment landed, within LANDING_DEADLINE_MS: past it, not known. */
export function landing(p: Pending, deps: LandingDeps = defaultLandingDeps(), deadlineMs = LANDING_DEADLINE_MS): Promise<Landing> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Landing>((res) => {
    timer = setTimeout(() => res({ status: "unknown", detail: `chain not read within ${deadlineMs / 1000} s` }), deadlineMs);
  });
  const work = (p.kind === "evm" ? evmLanding(p, deps) : solanaLanding(p, deps)).catch((e): Landing => ({ status: "unknown", detail: String(e) }));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
