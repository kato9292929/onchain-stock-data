// Delivery Receipt (npm @x402jp/delivery-receipt-seller, kato9292929/delivery-receipt) for the
// paid mainnet routes: a settled 2xx gets a signed X-Delivery-Receipt and is recorded with the
// URL it was paid for; a request carrying X-Payment-Refetch is served from that record only.
//
// RECEIPT_SIGNING_KEY is required: without it the server does not start (instrumentation.ts).
// Records go to the same Upstash Redis as the catalysts (UPSTASH_REDIS_REST_URL / _TOKEN,
// keys receipt:*, 8 days). Outside production, without Upstash (or with RECEIPT_STORE=file),
// they go to files (RECEIPT_STORE_DIR, default /tmp/osd-receipts). In production
// (VERCEL_ENV=production) /tmp is never used: without Upstash nothing is recorded, an error is
// logged at start, and refetch answers 503.
//
// The x402 2026-11-15 check: a refetch used to fall back to "is there a payment of this amount
// on chain?" when no record existed, which let one payment be re-spent on any other URL of the
// same price. That path is gone: no record, or a record for another URL, is 404.
//
// After a settled body is sent, the settlement transaction is checked on chain (status, USDC
// into payTo, exact amount). A failure is marked on the record and logged; a payer whose
// payment did not match is refused with 402 from then on (lib/payer-blocklist.ts).
import type { RouteConfig } from "@x402/core/server";
import type { PaymentOption } from "@x402/core/http";
import {
  FileStore,
  MemoryStore,
  REFETCH_HEADER,
  RECEIPT_HEADER,
  EXPOSE_HEADERS,
  PAYMENT_HEADERS,
  PAYMENT_RESPONSE_HEADERS,
  UpstashStore,
  createReceiptSeller,
  decodePaymentHeader,
  decodeSettleResponse,
  getEvmAuthorization,
  isEvmNetwork,
  normalizeNetwork,
  solanaPayerSignatures,
  type PaymentRequirement,
  type ReceiptSeller,
  type ReceiptStore,
} from "@x402jp/delivery-receipt-seller";
import { ASSET_POLYGON_JPYC, ASSET_SOLANA_USDC, JPYC_EIP712_EXTRA, POLYGON_NETWORK, SOLANA_NETWORK, USDC_EIP712_EXTRA, legMethod } from "./x402";
import { evmRpcUrl, verifyEvmSettlement } from "./evm-confirm";
import { after } from "next/server";
import { getBase64Encoder, getTransactionDecoder } from "@solana/kit";
import { solanaRpcUrl, verifySettlement, type SettlementResult } from "./solana-confirm";
import { payerBlocklist, type PayerBlocklist } from "./payer-blocklist";
import { checkRefetchSignature, REFETCH_SIGNATURE_HEADER, REFETCH_SIGNATURE_MAX_AGE_S } from "./refetch-auth";
import { jsonRpc, landing, paymentKeyOf, pendingFrom, type Landing, type Pending } from "./settle-recovery";
import { CLAIM_FIRST_TTL_S, CLAIM_TTL_S, claimKey, claimStore, type ClaimStore } from "./payment-claims";
import { createHash, randomUUID } from "node:crypto";

export type ReceiptStoreKind = "upstash" | "file" | "none";

/** Where receipts are kept, from the environment. Production never uses /tmp. Pure. */
export function receiptStoreKind(env: NodeJS.ProcessEnv = process.env): ReceiptStoreKind {
  if (env.RECEIPT_STORE !== "file" && env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) return "upstash";
  if (env.VERCEL_ENV === "production") return "none";
  return "file";
}

function storeFor(kind: ReceiptStoreKind): ReceiptStore {
  if (kind === "upstash") {
    return new UpstashStore({
      url: process.env.UPSTASH_REDIS_REST_URL!,
      token: process.env.UPSTASH_REDIS_REST_TOKEN!,
      keyPrefix: "receipt:",
    });
  }
  if (kind === "file") return new FileStore(process.env.RECEIPT_STORE_DIR ?? "/tmp/osd-receipts");
  // "none": the seller still needs a store to exist; it is never written or read.
  return new MemoryStore();
}

let seller: ReceiptSeller | null = null;

/** Created on first use (throws when RECEIPT_SIGNING_KEY is not set). */
export function receiptSeller(): ReceiptSeller {
  if (!seller) {
    const kind = receiptStoreKind();
    if (kind === "none") {
      console.error(
        "[receipts] production without UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN: delivery records are " +
          "not kept (no /tmp in production) and X-Payment-Refetch answers 503. Add the Upstash variables in Vercel.",
      );
    }
    seller = createReceiptSeller({ store: storeFor(kind) });
  }
  return seller;
}

/** "$0.01" / 0.01 → "10000" (USDC, 6 decimals). */
export function moneyToAtomic(price: string | number): string {
  const m = /^\$?(\d+)(?:\.(\d{1,6}))?$/.exec(String(price).trim());
  if (!m) throw new Error(`bad price: ${price}`);
  return String(BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0"));
}

/**
 * The single Solana-USDC requirement a route charges, or null when receipts do not apply
 * (several legs, another network or asset — e.g. the Base Sepolia testnet demo).
 */
export function solanaRequirement(rc: RouteConfig): PaymentRequirement | null {
  const raw = rc.accepts;
  const accepts: PaymentOption[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  if (accepts.length !== 1) return null;
  const a = accepts[0];
  if (a.network !== SOLANA_NETWORK || a.scheme !== "exact" || typeof a.payTo !== "string") return null;
  const p = a.price as unknown;
  if (typeof p === "object" && p !== null) {
    const { amount, asset } = p as { amount?: unknown; asset?: unknown };
    if (asset !== ASSET_SOLANA_USDC || typeof amount !== "string") return null;
    return { network: a.network, payTo: a.payTo, asset: ASSET_SOLANA_USDC, amount };
  }
  return { network: a.network, payTo: a.payTo, asset: ASSET_SOLANA_USDC, amount: moneyToAtomic(p as string | number) };
}

/**
 * The JPYC-on-Polygon requirement of a route's JPYC leg (lib/x402 jpycLeg), or null when the leg is not
 * exactly that: Polygon, the JPYC contract, an atomic amount. The EIP-712 domain (name, version) is what
 * the refetch signer check recovers the buyer's EIP-3009 signature against.
 */
export function jpycRequirement(leg: PaymentOption | undefined): PaymentRequirement | null {
  if (!leg || leg.network !== POLYGON_NETWORK || leg.scheme !== "exact" || typeof leg.payTo !== "string") return null;
  const p = leg.price as { amount?: unknown; asset?: unknown } | undefined;
  if (!p || typeof p !== "object" || typeof p.amount !== "string" || String(p.asset).toLowerCase() !== ASSET_POLYGON_JPYC.toLowerCase()) return null;
  return {
    network: POLYGON_NETWORK,
    payTo: leg.payTo,
    asset: ASSET_POLYGON_JPYC,
    amount: p.amount,
    extra: { name: JPYC_EIP712_EXTRA.name, version: JPYC_EIP712_EXTRA.version },
  };
}

/**
 * The requirement of one EVM leg (JPYC on Polygon, USDC on Base or Polygon), or null for anything else. The
 * EIP-712 domain (name, version) is what the refetch signer check recovers the buyer's EIP-3009 signature against.
 */
export function evmRequirement(leg: PaymentOption | undefined): PaymentRequirement | null {
  if (!leg) return null;
  const method = legMethod(leg);
  if (method === "polygon-jpyc") return jpycRequirement(leg);
  if (method !== "base-usdc" && method !== "polygon-usdc") return null;
  if (leg.scheme !== "exact" || typeof leg.payTo !== "string") return null;
  const p = leg.price as { amount?: unknown; asset?: unknown };
  if (typeof p.amount !== "string") return null;
  return { network: String(leg.network), payTo: leg.payTo, asset: String(p.asset), amount: p.amount, extra: { ...USDC_EIP712_EXTRA } };
}

// ── delivery ──────────────────────────────────────────────────────────────

export const PAID_CACHE_CONTROL = "no-store, private";

/** What the after-delivery chain check found, kept on the delivery record. */
export interface ChainCheck {
  status: SettlementResult["status"];
  detail: string;
  checked_at: string;
}

export interface ReceiptDeps {
  seller: ReceiptSeller;
  storeKind: ReceiptStoreKind;
  /** Reads the settlement transaction on chain (lib/solana-confirm verifySettlement). */
  /** `payer`: on Polygon, the signed EIP-3009 `from`; only Transfers from it count. */
  verify: (signature: string, requirement: PaymentRequirement, payer?: string) => Promise<SettlementResult>;
  /** Runs work after the response is sent (next/server `after`). */
  defer: (work: () => Promise<void>) => void;
  blocklist: PayerBlocklist;
  log?: (line: string) => void;
  now?: () => Date;
  /** Whether a kept payment whose settle failed has landed since (lib/settle-recovery). */
  land?: (p: Pending) => Promise<Landing>;
  /** The paying wallet of a Solana delivery recorded before 2026-12-25 (records since keep payer_address). */
  solanaPayerAddress?: (record: { payment_id: string; payer: string; network: string }) => Promise<string | null>;
  /** One payment, one URL (lib/payment-claims). Omitted: by the store kind. null: nothing is claimed. */
  claims?: ClaimStore | null;
}

/** What a delivery record may carry besides the package's fields. */
type Extra = { payer_address?: string; pending?: Pending; chain_check?: ChainCheck };

/** The paying wallet of a Solana transaction, read on chain: the account whose signature is the payer's. */
export async function solanaPayerAddressOnChain(record: { payment_id: string; payer: string; network: string }): Promise<string | null> {
  const tx = (await jsonRpc()(solanaRpcUrl(record.network), "getTransaction", [record.payment_id, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }])) as {
    transaction?: { signatures?: string[]; message?: { accountKeys?: string[] } };
  } | null;
  const i = tx?.transaction?.signatures?.indexOf(record.payer) ?? -1;
  return i >= 0 ? (tx?.transaction?.message?.accountKeys?.[i] ?? null) : null;
}

/** A body kept for a payment whose settle failed and whose landing is not known yet. */
export function pendingRecord(input: { pending: Pending; resource: string; body: Uint8Array; contentType: string; now: Date }) {
  const p = input.pending;
  return {
    payment_id: p.kind === "evm" ? p.nonce : p.buyer_signature,
    network: p.network,
    resource: input.resource,
    payer: p.kind === "evm" ? p.from : p.buyer_signature,
    payer_address: p.kind === "evm" ? p.from : p.buyer,
    body: Buffer.from(input.body).toString("base64"),
    content_type: input.contentType,
    body_sha256: createHash("sha256").update(input.body).digest("base64url"),
    issued_at: input.now.toISOString(),
    pending: p,
  };
}

/** What a request answers while a payment's landing is not known: never "nothing was charged". */
export function paymentChecking(input: { paymentId: string | null; resource: string; detail: string }) {
  return json(
    503,
    {
      error: "payment_checking",
      message:
        "The payment was signed but its settlement did not complete, and the chain does not say yet whether it went through. " +
        "Do not pay again for this request." +
        (input.paymentId
          ? " Fetch it later with the refetch below: if the payment landed you get the data; if it never can, the answer says so and you can pay again."
          : " Nothing could be kept for a refetch on this deployment; if the payment shows on chain, contact the seller with it."),
      detail: input.detail,
      ...(input.paymentId
        ? {
            refetch: {
              url: input.resource,
              headers: { "X-Payment-Refetch": input.paymentId, [REFETCH_SIGNATURE_HEADER]: "<unix seconds>.<signature by the paying wallet>" },
              message: `OSD refetch\nresource: ${input.resource}\npayment: ${input.paymentId}\ntime: <unix seconds>`,
              docs: "https://osd.x402jp.com/docs#payment",
            },
          }
        : {}),
    },
    { "retry-after": "30" },
  );
}

export const defaultReceiptDeps = (): ReceiptDeps => ({
  seller: receiptSeller(),
  storeKind: receiptStoreKind(),
  // Solana: the transaction signature; Base / Polygon: the transaction hash, read on that chain.
  verify: (tx, r, payer) =>
    isEvmNetwork(normalizeNetwork(r.network))
      ? verifyEvmSettlement(tx, { ...r, from: payer }, { rpcUrl: evmRpcUrl(r.network) })
      : verifySettlement(tx, r, { rpcUrl: solanaRpcUrl(r.network) }),
  defer: (work) => after(work),
  blocklist: payerBlocklist(),
  land: (p) => landing(p),
  solanaPayerAddress: solanaPayerAddressOnChain,
});

export interface WithReceiptsOptions {
  /** The x402 paywall (verify → handler → settle). `claimed`: this payment is held for this URL alone. */
  paywalled: (req: Request, ctx: { claimed: boolean }) => Promise<Response>;
  requirement: PaymentRequirement;
  /** The URL paid for: PUBLIC_BASE_URL + path + query of this request. */
  resource: string;
  /** Called once a settled 2xx is about to be sent. */
  onDelivered?: (body: Uint8Array, contentType: string) => Promise<void>;
}

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": PAID_CACHE_CONTROL,
      "access-control-expose-headers": EXPOSE_HEADERS,
      ...extra,
    },
  });

const pick = (req: { headers: Headers }, names: readonly string[]) => {
  for (const n of names) {
    const v = req.headers.get(n);
    if (v) return v;
  }
  return null;
};

const is2xx = (s: number) => s >= 200 && s < 300;

/** The wallets that signed a Solana payment (the buyer; the fee payer has not signed yet). */
export function solanaSignerAddresses(paymentHeader: string | null): string[] {
  const p = decodePaymentHeader(paymentHeader);
  // solanaPayerSignatures checks every signature against the message; none valid → none.
  if (!p || solanaPayerSignatures(p).length === 0) return [];
  try {
    const txB64 = (p.payload as { transaction?: string })?.transaction ?? "";
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(txB64));
    return Object.entries(tx.signatures)
      .filter(([, sig]) => sig && !sig.every((b) => b === 0))
      .map(([addr]) => addr);
  } catch {
    return [];
  }
}

/** The wallets a payment header is paid from: Solana signers, or the EIP-3009 `from` (lowercase) on EVM. */
export function payerAddresses(paymentHeader: string | null, network: string): string[] {
  if (isEvmNetwork(network)) {
    const p = decodePaymentHeader(paymentHeader);
    const from = p ? getEvmAuthorization(p)?.authorization.from : undefined;
    return from ? [from.toLowerCase()] : [];
  }
  return solanaSignerAddresses(paymentHeader);
}

const sameAddress = (a: string, b: string, network: string) => (isEvmNetwork(network) ? a.toLowerCase() === b.toLowerCase() : a === b);

async function markRecord(seller: ReceiptSeller, paymentId: string, check: ChainCheck) {
  const rec = await seller.store.get(paymentId);
  if (!rec) return;
  await seller.store.put({ ...rec, chain_check: check } as typeof rec, seller.retentionS);
}

/**
 * Delivery Receipts around a paywalled handler.
 *
 *   paid request    a payer refused earlier (blocklist) → 402, before verify / settle.
 *                   Otherwise verify → handler → settle (x402). A settled 2xx is recorded
 *                   with the URL paid for and sent at once, with a signed receipt and
 *                   Cache-Control: no-store, private. After it is sent, the settlement
 *                   transaction is checked on chain; anything but "ok" is marked on the
 *                   record and logged, and a mismatching payer is blocked.
 *   refetch         X-Payment-Refetch: the record of that payment, for this same URL, paid by
 *                   the signer of the re-sent payment header — else 404. A record whose chain
 *                   check failed or did not match is refused (402). No store: 503.
 */
export function withReceipts(deps: ReceiptDeps, opts: WithReceiptsOptions) {
  const { seller, storeKind } = deps;
  const network = normalizeNetwork(opts.requirement.network);
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((l: string) => console.error(l));
  const claims = deps.claims === undefined ? claimStore(storeKind) : deps.claims;
  /** Claim a payment for this URL: won, held by this URL already, or held by another (the holder). */
  // A claim holds "<resource> <request token>": the payment belongs to the first request that presented it.
  const claimFor = async (p: Pending | null, value: string, suffix = "", ttlS = CLAIM_TTL_S): Promise<{ ok: boolean; won: boolean; holder: string | null }> => {
    if (!p || !claims) return { ok: false, won: false, holder: null };
    try {
      const r = await claims.claim(claimKey(network, paymentKeyOf(p)) + suffix, value, ttlS);
      return { ok: true, won: r.won, holder: r.holder };
    } catch (e) {
      log(`[x402 claim] not readable: ${e instanceof Error ? e.message : e}`);
      return { ok: false, won: false, holder: null };
    }
  };
  const heldFor = (holder: string | null) => (holder ?? "").split(" ")[0];
  // Never says which URL holds it: whoever has a copy of a payment header could learn what the buyer bought.
  const inUse = () =>
    json(409, {
      error: "payment_in_use",
      message:
        "This payment was already presented. One payment pays for one request: if that request answered payment_checking, " +
        "use the signed refetch it named; if it was delivered, refetch it there. If it answered 402 or payment_unavailable, " +
        "that attempt charged nothing: sign a new payment.",
    });

  return async (req: Request): Promise<Response> => {
    const paymentHeader = pick(req, PAYMENT_HEADERS);
    const refetchId = req.headers.get(REFETCH_HEADER);

    if (refetchId !== null) {
      if (storeKind === "none") return json(503, { error: "refetch_unavailable", message: "Delivery records are not kept on this deployment." });
      const id = refetchId.trim();
      if (!id) return json(400, { error: "refetch_bad_request", detail: `empty ${REFETCH_HEADER}` });
      let record;
      try {
        record = (await seller.store.get(id)) ?? (await seller.store.get(id.toLowerCase()));
      } catch {
        return json(503, { error: "refetch_unavailable" });
      }
      if (!record || record.resource !== opts.resource || normalizeNetwork(record.network) !== network) {
        return json(404, { error: "refetch_not_found", detail: "no delivery of this payment for this URL" });
      }
      // The paying wallet must sign this refetch now (lib/refetch-auth): the payment header itself is public on chain.
      const extra = record as typeof record & Extra;
      const evm = isEvmNetwork(network);
      let payer: string | null = evm ? record.payer.toLowerCase() : (extra.payer_address ?? null);
      if (!payer && !evm) payer = await (deps.solanaPayerAddress ?? solanaPayerAddressOnChain)(record).catch(() => null);
      if (!payer) return json(503, { error: "refetch_unavailable", detail: "the paying wallet of this delivery could not be read; retry shortly" });
      const auth = await checkRefetchSignature({
        header: req.headers.get(REFETCH_SIGNATURE_HEADER),
        resource: opts.resource,
        paymentId: id,
        payer,
        evm,
        nowS: Math.floor(now().getTime() / 1000),
      });
      if (!auth.ok) {
        return json(401, {
          error: "refetch_unauthorized",
          detail: auth.reason,
          message: `Sign "OSD refetch\nresource: ${opts.resource}\npayment: ${id}\ntime: <unix seconds>" with the wallet that paid (EVM: EIP-191 personal_sign; Solana: ed25519 signMessage) and send ${REFETCH_SIGNATURE_HEADER}: <unix seconds>.<signature>, within ${REFETCH_SIGNATURE_MAX_AGE_S / 60} minutes.`,
        });
      }
      if (extra.pending) {
        // The payment must still be this URL's (lib/payment-claims).
        const c = await claimFor(extra.pending, `${opts.resource} refetch`);
        if (c.ok && heldFor(c.holder) !== opts.resource) return inUse();
        // A payment whose settle failed: has it landed since?
        const l = await (deps.land ?? landing)(extra.pending).catch((e): Landing => ({ status: "unknown", detail: String(e) }));
        log(`[x402 refetch] pending payment ${record.payment_id} on ${network}: ${l.status} ${"detail" in l ? l.detail : l.tx}`);
        if (l.status === "unknown") return paymentChecking({ paymentId: id, resource: opts.resource, detail: l.detail });
        if (l.status === "not_paid") {
          return json(410, { error: "payment_not_completed", message: "The payment never completed on chain. Nothing was charged. Pay again to get the data.", detail: l.detail });
        }
        if (!c.ok) return paymentChecking({ paymentId: id, resource: opts.resource, detail: "the payment's claim could not be read" });
        // Only the first of concurrent refetches turns it into a payment; the others are refetches of it.
        const first = (await claimFor(extra.pending, "1", ":resolved")).won;
        const { pending: _p, ...rest } = extra;
        void _p;
        const issued = now().toISOString();
        try {
          await seller.store.put({ ...rest, issued_at: issued } as typeof record, seller.retentionS);
        } catch (e) {
          log(`[x402 refetch] could not settle the record of ${record.payment_id}: ${e}`);
        }
        const body = new Uint8Array(Buffer.from(record.body, "base64"));
        const { header } = seller.issueReceipt({ payment_id: record.payment_id, network, resource: opts.resource, body, delivery: "first" });
        return new Response(Buffer.from(body), {
          status: 200,
          headers: {
            "content-type": record.content_type,
            "cache-control": PAID_CACHE_CONTROL,
            [RECEIPT_HEADER.toLowerCase()]: header,
            ...(first ? { "payment-response": Buffer.from(JSON.stringify({ success: true, transaction: l.tx, network, payer: l.payer })).toString("base64") } : {}),
            "access-control-expose-headers": `${EXPOSE_HEADERS}, PAYMENT-RESPONSE`,
          },
        });
      }
      const check = extra.chain_check;
      if (check && (check.status === "failed" || check.status === "mismatch")) {
        return json(402, { error: "payment_rejected", detail: check.detail });
      }
      if (now().getTime() - Date.parse(record.issued_at) > seller.refetchWindowS * 1000) {
        return json(410, { error: "refetch_expired" });
      }
      const body = new Uint8Array(Buffer.from(record.body, "base64"));
      const { header } = seller.issueReceipt({ payment_id: record.payment_id, network, resource: opts.resource, body, delivery: "refetch" });
      return new Response(Buffer.from(body), {
        status: 200,
        headers: {
          "content-type": record.content_type,
          "cache-control": PAID_CACHE_CONTROL,
          [RECEIPT_HEADER.toLowerCase()]: header,
          "access-control-expose-headers": EXPOSE_HEADERS,
        },
      });
    }

    // A payer whose earlier payment did not match is refused before verify / settle.
    if (paymentHeader) {
      // Our own receiving address is never refused (a self-payment nets 0 and once blocked it, 2026-12-02).
      for (const a of payerAddresses(paymentHeader, network).filter((x) => !sameAddress(x, opts.requirement.payTo, network))) {
        let blocked = false;
        try {
          blocked = await deps.blocklist.has(a);
        } catch {
          blocked = false;
        }
        if (blocked) {
          return json(402, {
            error: "payer_blocked",
            message: "An earlier payment from this wallet did not match the payment requirements; payments from it are not accepted.",
          });
        }
      }
    }

    // One payment, one URL: claimed before verify and settle (lib/payment-claims).
    let claimed = false;
    if (paymentHeader) {
      // Held by this request alone: the same payment again, even on the same URL (a copy of a settled header), is
      // refused here, so a failed settle's chain check can only ever deliver to the request that first presented it.
      const token = `${opts.resource} ${randomUUID()}`;
      const payment = pendingFrom(paymentHeader, opts.requirement);
      // Short at first: a header that never passes verify should not hold a key for days.
      const c = await claimFor(payment, token, "", CLAIM_FIRST_TTL_S);
      if (c.ok && c.holder !== token) return inUse();
      // Where claims are kept and cannot be read now, nothing goes on to verify (fail closed).
      if (payment && claims && !c.ok) {
        return json(503, { error: "payment_unavailable", message: "The seller could not check this payment right now. Nothing was charged; retry shortly with the same payment." }, { "retry-after": "10" });
      }
      claimed = c.ok && c.won;
    }

    const res = await opts.paywalled(req, { claimed });
    // Past verify (a delivery, or a settle that was tried): the claim is kept as long as the delivery record.
    if (claimed && claims && (is2xx(res.status) || (res.status >= 400 && !res.headers.has("PAYMENT-REQUIRED")))) {
      const payment = pendingFrom(paymentHeader, opts.requirement);
      if (payment) await claims.extend(claimKey(network, paymentKeyOf(payment)), CLAIM_TTL_S).catch((e) => log(`[x402 claim] not extended: ${e}`));
    }
    if (!is2xx(res.status)) return res;
    const settle = decodeSettleResponse(pick(res, PAYMENT_RESPONSE_HEADERS));
    if (!settle || settle.success !== true) return res;

    const body = new Uint8Array(await res.arrayBuffer());
    const headers = new Headers(res.headers);
    const contentType = headers.get("content-type") ?? "application/octet-stream";

    // Recorded before it is sent, with the URL paid for.
    let receiptHeader: string | null = null;
    let paymentId: string | null = null;
    if (storeKind !== "none") {
      const prepared = await seller.recordFirstDelivery({
        requirement: opts.requirement,
        resource: opts.resource,
        paymentHeader,
        settle,
        body,
        contentType,
      });
      receiptHeader = prepared?.header ?? null;
      paymentId = prepared?.record.payment_id ?? null;
      // Solana: keep the paying wallet, which a refetch must sign with (the record's payer is its signature).
      const buyer = prepared && !isEvmNetwork(network) ? solanaSignerAddresses(paymentHeader)[0] : undefined;
      if (prepared && buyer) {
        await seller.store.put({ ...prepared.record, payer_address: buyer } as typeof prepared.record, seller.retentionS).catch((e) => log(`[x402] could not keep the payer of ${paymentId}: ${e}`));
      }
    }
    if (opts.onDelivered) await opts.onDelivered(body, contentType);

    // After the body is sent: is the payment really on chain, to us, in full?
    const tx = typeof settle.transaction === "string" ? settle.transaction : "";
    const settledPayer = typeof settle.payer === "string" ? settle.payer : null;
    const evm = isEvmNetwork(network);
    const signedFrom = evm ? payerAddresses(paymentHeader, network)[0] : undefined;
    deps.defer(async () => {
      const r: SettlementResult = tx
        ? await deps.verify(tx, opts.requirement, signedFrom).catch((e) => ({ status: "unverified" as const, detail: String(e), payer: null, received: null }))
        : { status: "unverified", detail: "no transaction in PAYMENT-RESPONSE", payer: null, received: null };
      if (r.status === "ok") return;
      const check: ChainCheck = { status: r.status, detail: r.detail, checked_at: now().toISOString() };
      log(`[x402 chain-check] ${r.status} tx=${tx || "-"} resource=${opts.resource} payer=${r.payer ?? settledPayer ?? "-"}: ${r.detail}`);
      if (paymentId) await markRecord(seller, paymentId, check).catch((e) => log(`[x402 chain-check] could not mark record: ${e}`));
      if (r.status === "mismatch") {
        // A payment from payTo to itself nets 0: logged and marked, but our own address is never blocked.
        // On Polygon only the signed `from` (and the facilitator's payer) is blocked, never an address read from a public RPC.
        const who = [...new Set([evm ? null : r.payer, settledPayer, ...payerAddresses(paymentHeader, network)].filter((x): x is string => typeof x === "string" && x !== "" && !sameAddress(x, opts.requirement.payTo, network)).map((x) => (isEvmNetwork(network) ? x.toLowerCase() : x)))];
        for (const a of who) await deps.blocklist.add(a, `${r.detail} (tx ${tx})`).catch((e) => log(`[x402 chain-check] could not block ${a}: ${e}`));
      }
    });

    if (receiptHeader) headers.set(RECEIPT_HEADER, receiptHeader);
    headers.set("cache-control", PAID_CACHE_CONTROL);
    const expose = new Set(
      `${headers.get("access-control-expose-headers") ?? ""}, ${EXPOSE_HEADERS}`.split(",").map((s) => s.trim()).filter(Boolean),
    );
    headers.set("access-control-expose-headers", [...expose].join(", "));
    headers.delete("content-length");
    return new Response(body.byteLength ? Buffer.from(body) : null, { status: res.status, statusText: res.statusText, headers });
  };
}
