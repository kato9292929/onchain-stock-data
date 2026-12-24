// The after-delivery chain check for an EVM payment (JPYC on Polygon, USDC on Base or Polygon) (lib/receipts.ts): read the settlement
// transaction's receipt and confirm it succeeded and moved exactly `amount` of `asset` into payTo.
// The EVM counterpart of lib/solana-confirm verifySettlement, with the same result shape.
import type { SettlementResult } from "./solana-confirm";

/** keccak256("Transfer(address,address,uint256)") */
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** keccak256("AuthorizationUsed(address,bytes32)"): EIP-3009, emitted by the token when a nonce is spent (JPYC does). */
export const AUTHORIZATION_USED_TOPIC = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";

/** Public Polygon RPC (no key). POLYGON_RPC_URL overrides it. */
export const DEFAULT_POLYGON_RPC_URL = "https://polygon.drpc.org";
export const polygonRpcUrl = (env: NodeJS.ProcessEnv = process.env) => env.POLYGON_RPC_URL || DEFAULT_POLYGON_RPC_URL;
/** Public Base RPC (no key). BASE_RPC_URL overrides it. */
export const DEFAULT_BASE_RPC_URL = "https://mainnet.base.org";
export const baseRpcUrl = (env: NodeJS.ProcessEnv = process.env) => env.BASE_RPC_URL || DEFAULT_BASE_RPC_URL;
/** The RPC for an EVM payment's chain: Base (eip155:8453) or Polygon (everything else here: eip155:137). */
export const evmRpcUrl = (network: string, env: NodeJS.ProcessEnv = process.env) => (network === "eip155:8453" ? baseRpcUrl(env) : polygonRpcUrl(env));

type Log = { address?: string; topics?: string[]; data?: string };
type TxReceipt = { status?: string; logs?: Log[] } | null;

const topicAddress = (t: string | undefined) => (t && t.length >= 42 ? `0x${t.slice(-40)}`.toLowerCase() : "");

/** What a transaction receipt says about one payment. Pure. */
/** With `want.from` (the signed EIP-3009 payer), only Transfers from that address count. With `want.nonce`, the
 * transaction must also spend that authorization (the token's AuthorizationUsed(from, nonce) log). */
export function readEvmSettlement(r: TxReceipt, want: { payTo: string; asset: string; amount: string; from?: string; nonce?: string }): SettlementResult {
  if (!r) return { status: "unverified", detail: "transaction not found (yet)", payer: null, received: null };
  const asset = want.asset.toLowerCase();
  const payTo = want.payTo.toLowerCase();
  const from = want.from?.toLowerCase();
  let received = 0n;
  let payer: string | null = null;
  for (const l of r.logs ?? []) {
    if ((l.address ?? "").toLowerCase() !== asset || l.topics?.[0] !== TRANSFER_TOPIC) continue;
    if (topicAddress(l.topics[2]) !== payTo) continue;
    if (from && topicAddress(l.topics[1]) !== from) continue;
    received += BigInt(l.data && l.data !== "0x" ? l.data : "0x0");
    payer = topicAddress(l.topics[1]) || payer;
  }
  if (r.status !== "0x1") return { status: "failed", detail: `transaction status ${r.status ?? "unknown"}`, payer, received: received.toString() };
  if (want.nonce) {
    const nonce = want.nonce.toLowerCase();
    const used = (r.logs ?? []).some(
      (l) => (l.address ?? "").toLowerCase() === asset && l.topics?.[0] === AUTHORIZATION_USED_TOPIC && (!from || topicAddress(l.topics[1]) === from) && (l.topics[2] ?? "").toLowerCase() === nonce,
    );
    if (!used) return { status: "mismatch", detail: `transaction does not spend authorization nonce ${want.nonce}`, payer, received: received.toString() };
  }
  if (received !== BigInt(want.amount)) {
    return { status: "mismatch", detail: `payTo received ${received} of ${want.asset}, expected ${want.amount}`, payer, received: received.toString() };
  }
  return { status: "ok", detail: "paid", payer, received: received.toString() };
}

export async function verifyEvmSettlement(
  txHash: string,
  want: { payTo: string; asset: string; amount: string; from?: string; nonce?: string },
  opts: { rpcUrl: string; fetchImpl?: typeof fetch; attempts?: number; intervalMs?: number },
): Promise<SettlementResult> {
  const f = opts.fetchImpl ?? fetch;
  const attempts = opts.attempts ?? 4; // 4 × (6s + 2s) ≈ 30s, inside a 60s function
  let last: SettlementResult = { status: "unverified", detail: "not asked", payer: null, received: null };
  for (let i = 0; i < attempts; i += 1) {
    try {
      const r = await f(opts.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [txHash] }),
        signal: AbortSignal.timeout(6000),
      });
      const j = r.ok ? ((await r.json()) as { result?: TxReceipt; error?: unknown }) : null;
      last = !j || j.error
        ? { status: "unverified", detail: `rpc error: ${r.status} ${JSON.stringify(j?.error ?? "")}`, payer: null, received: null }
        : readEvmSettlement(j.result ?? null, want);
    } catch (e) {
      last = { status: "unverified", detail: `rpc unreachable: ${e instanceof Error ? e.message : e}`, payer: null, received: null };
    }
    if (last.status !== "unverified") return last;
    if (i < attempts - 1) await new Promise((res) => setTimeout(res, opts.intervalMs ?? 2000));
  }
  return last;
}
