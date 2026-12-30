import { NextRequest, NextResponse } from "next/server";
import { withX402 } from "@x402/next";
import type { RouteConfig } from "@x402/core/server";
import type { PaymentOption } from "@x402/core/http";
import type { Price } from "@x402/core/types";
import {
  assertSolanaExactUsdc,
  assertEveryChain,
  BASE_NETWORK,
  buildRouteConfig,
  evmUsdcLeg,
  legMethod,
  jpycLeg,
  POLYGON_NETWORK,
  buildSolanaOnlyRouteConfig,
  buildTestnetRouteConfig,
  isInternalAuthed,
  solanaUsdcUnits,
  x402Server,
  x402TestnetServer,
  PUBLIC_BASE_URL,
} from "./x402";
import { PAID_CACHE_CONTROL, defaultReceiptDeps, evmRequirement, paymentChecking, pendingRecord, solanaRequirement, withReceipts, type ReceiptDeps } from "./receipts";
import type { PaymentRequirement } from "@x402jp/delivery-receipt-seller";
import { PAYMENT_HEADERS, decodePaymentHeader } from "@x402jp/delivery-receipt-seller";
import { MAX_PENDING_VALIDITY_S, landing, pendingFrom, type Landing, type Pending } from "./settle-recovery";
import {
  L402_REFETCH_DAYS,
  challengeHeaders,
  fetchInvoice,
  l402Config,
  mintMacaroon,
  parseL402Authorization,
  verifyCredential,
  type L402Config,
} from "./l402";
import { l402PriceSats, type L402PriceKey } from "./l402-prices";
import { l402DeliveryStore, type L402DeliveryStore } from "./l402-store";
import { noteStat, type StatEvent } from "./pay-stats";

type Handler = (req: NextRequest) => Promise<NextResponse> | NextResponse;

// CORS preset shared across every paywalled endpoint and the discovery
// descriptor. Open `Access-Control-Allow-Origin: *` because x402 endpoints
// are public-by-design — payment is the auth, not the origin.
//
// `X-PAYMENT` is the header browser-based agents send to settle. `Content-Type`
// covers POST /api/analyst (application/json). `PAYMENT-REQUIRED` and
// `PAYMENT-RESPONSE` are the v2 challenge / receipt headers, exposed so
// browser fetch() callers can read them after a 402 or a 200+settlement.
export const CORS_ALLOW_HEADERS = "X-PAYMENT, PAYMENT-SIGNATURE, Content-Type, X-Internal-Key, X-Payment-Refetch, Authorization";
export const CORS_ALLOW_METHODS = "GET, POST, OPTIONS";
export const CORS_EXPOSE_HEADERS =
  "PAYMENT-REQUIRED, PAYMENT-RESPONSE, payment-required, payment-response, X-Delivery-Receipt, WWW-Authenticate";

const CORS_BASE_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
  "Access-Control-Allow-Methods": CORS_ALLOW_METHODS,
  "Access-Control-Max-Age": "86400",
};

/** Shared OPTIONS handler. Re-export from each route file as `OPTIONS`. */
export function corsPreflight(): NextResponse {
  return new NextResponse(null, { status: 204, headers: CORS_BASE_HEADERS });
}

/** Add CORS + expose-headers to any outgoing response (200, 402, 5xx). */
function applyCors(res: NextResponse): NextResponse {
  for (const [k, v] of Object.entries(CORS_BASE_HEADERS)) {
    if (!res.headers.has(k)) res.headers.set(k, v);
  }
  res.headers.set("Access-Control-Expose-Headers", CORS_EXPOSE_HEADERS);
  return res;
}

/**
 * Wrap a route handler so that:
 * - OPTIONS preflight short-circuits to 204 + CORS (never hits withX402);
 * - callers with a matching `X-Internal-Key` skip payment and hit the handler
 *   directly (zero cost);
 * - everyone else goes through `withX402`, which returns the v2 402 challenge
 *   on unpaid requests and settles payment via the configured facilitator;
 * - every response (200 / 402 / error) carries the CORS headers so
 *   browser-based agents can read the challenge cross-origin.
 */
/**
 * The x402 protocol version these routes speak. Mirrors the constant
 * @x402/core uses internally to index facilitator-supported kinds.
 */
const X402_VERSION = 2;

/** A RouteConfig's accept legs, always as an array. */
function acceptsOf(routeConfig: RouteConfig): PaymentOption[] {
  const raw = routeConfig.accepts;
  return Array.isArray(raw) ? raw : raw ? [raw] : [];
}

/**
 * The accept legs a live facilitator can verify right now.
 *
 * `buildPaymentRequirements` THROWS for a network whose facilitator never
 * reported its supported kinds, and the loop that walks `accepts` does not
 * catch it. So one unreachable facilitator takes down every route advertising
 * a leg on its network — a CDP outage would 500 each dual-leg /api/alpha/*
 * request even while Solana settles normally through PayAI. Filtering to the
 * live legs lets the route keep serving the chain that still works.
 */
export function verifiableAccepts(
  routeConfig: RouteConfig,
  server: Pick<typeof x402Server, "getSupportedKind"> = x402Server,
): PaymentOption[] {
  return acceptsOf(routeConfig).filter((leg) => {
    try {
      return (
        server.getSupportedKind(X402_VERSION, leg.network, leg.scheme) !==
        undefined
      );
    } catch {
      return false;
    }
  });
}

/**
 * True when the SDK failed because a facilitator was unreachable rather than
 * because the request was bad. Message matching is the only signal the SDK
 * offers (both cases throw a plain Error), so anything unrecognised keeps
 * falling through to the generic 500 below.
 */
function isFacilitatorUnavailable(err: unknown): boolean {
  const message = err instanceof Error ? err.message : "";
  return (
    message.includes("Facilitator does not support") ||
    message.includes("no supported payment kinds loaded")
  );
}

/**
 * Turn a settlement failure back into what it actually is: our problem.
 *
 * On 2026-10-08 five paid routes answered `HTTP 402 {}` all day, because our
 * PayAI free-tier allowance had run out mid-settle
 * (`errorReason: "free_tier_exhausted"`). To the buyer that reads as "pay me",
 * so a well-behaved agent re-presents a payment, gets 402 again, and gives up
 * having been told nothing true. The seller ran out of facilitator credit; the
 * buyer's request was fine and their money was never at risk. 402 is the wrong
 * thing to say.
 *
 * This is not a stray catch-all in the SDK — it is the designed shape of a
 * failed settlement. `@x402/core` routes every settle failure through a
 * dedicated builder, which offers US a hook to replace the body while fixing
 * the status:
 *
 *     // @x402/core/dist/esm/chunk-4CEZVZ3P.mjs:451
 *     async buildSettlementFailureResponse(failure, transportContext) {
 *       const customBody = routeConfig?.config.settlementFailedResponseBody
 *         ? await routeConfig.config.settlementFailedResponseBody(…) : void 0;
 *       return {
 *         status: 402,                                  // hardcoded
 *         headers: { "Content-Type": contentType, ...settlementHeaders },
 *         body: customBody ? customBody.body : {},      // our `{}`
 *       };
 *     }
 *
 * `@x402/next` returns that verbatim (`index.js:201-207`), so the response we
 * emitted carried a `PAYMENT-RESPONSE` receipt and no `PAYMENT-REQUIRED`.
 * `settlementFailedResponseBody` could carry the receipt into the body, but it
 * cannot touch the status — which is the part that lies — so the rewrite has to
 * happen out here.
 *
 * (`@x402/next` also ends its settlement try/catch with a bare
 * `status: 402` and no headers at all, but that branch is near-unreachable:
 * `processSettlement` converts every throw into a failure response except
 * `FacilitatorResponseError`, which becomes a 502. The test below covers it
 * anyway, since the header check catches both shapes.)
 *
 * Why keying on `PAYMENT-REQUIRED` is safe: in @x402/core 2.13.0 every other
 * 402 is built by `createHTTPResponse`, which always attaches the challenge
 * header — unpaid requests, "No matching payment requirements" (`:226`), and a
 * failed verify, which re-challenges rather than going silent (`:241-248`).
 * A settle failure is the only 402 on this host without that header, so a 402
 * lacking it cannot be paid by anyone and is never a challenge; it is a failure
 * on our side wearing a 402's clothes. 503 + `Retry-After` says so, and matches
 * what this file already returns when no facilitator is reachable at all.
 *
 * ONE ASSUMPTION, PINNED TO @x402/core 2.13.0: the challenge builder is
 * documented "v1 puts in body, v2 puts in header" (`:619`) while the
 * implementation sets the header unconditionally. If that branch ever returns,
 * a legitimate x402 v1 challenge would arrive header-less and this function
 * would bury it as a 503 — and v1 buyers are real (PayAI's /supported still
 * advertises `x402Version: 1` kinds). package.json pins @x402/core and
 * @x402/next to exactly 2.13.0; re-read `createHTTPPaymentRequiredResponse`
 * before bumping either.
 */
export function asPaymentUnavailable(
  res: NextResponse,
  routeConfig: RouteConfig,
  req: Request,
): NextResponse {
  if (res.status !== 402 || res.headers.has("PAYMENT-REQUIRED")) return res;
  // A browser (Accept: text/html + a Mozilla user agent) gets @x402/next's HTML paywall page: 402 with no
  // PAYMENT-REQUIRED header. That is a challenge, not a failed settlement. Until 2026-12-09 it was rewritten to
  // 503 "this seller could not settle", so anyone who opened a paid URL in a browser saw a seller failure and the
  // log counted a "settlement failed" with no payment involved. Only a request that carried a payment can have
  // failed to settle; anything else, and any HTML page, passes through unchanged.
  if (!PAYMENT_HEADERS.some((n) => req.headers.get(n))) return res;
  // With a payment attached, an HTML 402 can only be the paywall for a payment @x402 could not decode (no
  // verify or settle ran). No route here configures settlementFailedResponseBody / customPaywallHtml; if one
  // ever does, an HTML settle failure would pass through as a bare 402 — re-check this line then.
  if ((res.headers.get("content-type") ?? "").includes("text/html")) return res;

  // The facilitator's own words, when it left any. The settle receipt is where
  // `free_tier_exhausted` and its top-up URL live, and a seller who cannot see
  // this is reduced to guessing at a silent outage — which is what happened.
  const receipt = res.headers.get("PAYMENT-RESPONSE");
  console.error(
    `[x402] settlement failed on ${routeConfig.resource ?? "route"} — answering ` +
      `503 payment_unavailable instead of an unpayable 402. ` +
      `Facilitator receipt: ${receipt ?? "(none)"}`,
  );

  return NextResponse.json(
    {
      error: "payment_unavailable",
      message:
        "Your payment was presented correctly, but this seller could not settle it. " +
        "Nothing was charged. This is a seller-side condition, not a problem with " +
        "your request — retry shortly with a new payment (the same one is not accepted twice).",
      // Passed through verbatim so the buyer's log shows the real cause rather
      // than a bare 402. It is the facilitator's string, not ours.
      facilitator_receipt: receipt ?? null,
    },
    { status: 503, headers: { "Retry-After": "60" } },
  );
}

const asNext = (req: Request): NextRequest => (req instanceof NextRequest ? req : new NextRequest(req));
const toNext = (res: Response): NextResponse =>
  res instanceof NextResponse ? res : new NextResponse(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });

/** What a request's payment header says it accepted (v2 `accepted`: network and asset), or null. */
function accepted(req: Request): { network: string; asset: string } | null {
  for (const n of PAYMENT_HEADERS) {
    const v = req.headers.get(n);
    if (!v) continue;
    const p = decodePaymentHeader(v) as { accepted?: { network?: unknown; asset?: unknown } } | null;
    return typeof p?.accepted?.network === "string" ? { network: p.accepted.network, asset: String(p.accepted.asset ?? "") } : null;
  }
  return null;
}

/**
 * The leg a request pays on: the one whose network and asset its payment header names (two legs share Polygon:
 * JPYC and USDC, told apart by asset). No header, or nothing that matches: the first leg (Solana USDC), as before.
 */
export function legPaidOn(req: Request, legs: PaymentOption[]): PaymentOption | undefined {
  const a = accepted(req);
  if (a) {
    const m = legMethod({ network: a.network, asset: a.asset });
    const hit = m ? legs.find((l) => legMethod(l) === m) : undefined;
    if (hit) return hit;
  }
  return legs[0];
}

export interface PaidRouteOptions {
  /** Called once a settled 2xx is about to be sent (lib/receipts). */
  onDelivered?: (body: Uint8Array, contentType: string) => Promise<void>;
  /** Test seam: the receipt seller, store kind, chain check, deferral and blocklist. */
  receiptDeps?: () => ReceiptDeps;
  /** Also sold over Lightning (L402), at this price key of lib/l402-prices (null price → not offered). */
  l402?: L402PriceKey;
  /** Test seam for L402: configuration, prices, the invoice source and the clock. */
  l402Deps?: Partial<L402Deps>;
  /** Test seam: where x402 payments, refetches and challenges are counted (default lib/pay-stats noteStat). */
  note?: (e: StatEvent) => void;
}

/** "5000" with 6 decimals → "0.005". Pure. */
export function decimalOf(atomic: string, decimals: number): string {
  const n = atomic.replace(/^0+(?=\d)/, "").padStart(decimals + 1, "0");
  const whole = n.slice(0, n.length - decimals);
  const frac = n.slice(n.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

export interface L402Deps {
  config: () => L402Config | null;
  priceSats: (key: L402PriceKey) => number | null;
  fetchInvoice: typeof fetchInvoice;
  now: () => number;
  log: (line: string) => void;
  /** Where each payment's delivered body is kept for its refetches; null → L402 not offered. */
  store: () => L402DeliveryStore | null;
  /** Challenges (each makes an invoice) allowed per client IP; false → 429. */
  allowChallenge: (ip: string, now: number) => boolean;
  /** Where a payment, a refetch or a challenge is counted (lib/pay-stats). */
  note: (e: StatEvent) => void;
}

/**
 * Challenge budget per function instance: CHALLENGES_PER_IP per client (IPv6 counted per /64) and
 * CHALLENGES_TOTAL across all clients, within CHALLENGE_WINDOW_S. Each challenge asks the Lightning
 * address's provider for an invoice, so the total cap keeps that bounded whatever the addresses.
 */
const CHALLENGES_PER_IP = 10;
const CHALLENGES_TOTAL = 120;
const CHALLENGE_WINDOW_S = 600;
const ipKey = (ip: string) => (ip.includes(":") ? ip.split(":").slice(0, 4).join(":") + "::/64" : ip);
export function challengeLimiter(max = CHALLENGES_PER_IP, windowS = CHALLENGE_WINDOW_S, total = CHALLENGES_TOTAL) {
  const seen = new Map<string, number[]>();
  let all: number[] = [];
  return (ip: string, now: number): boolean => {
    all = all.filter((t) => t > now - windowS);
    if (all.length >= total) return false;
    const k = ipKey(ip);
    const recent = (seen.get(k) ?? []).filter((t) => t > now - windowS);
    if (recent.length >= max) {
      seen.set(k, recent);
      return false;
    }
    if (!seen.has(k) && seen.size >= 10_000) {
      for (const [key, ts] of seen) if (!ts.some((t) => t > now - windowS)) seen.delete(key);
      if (seen.size >= 10_000) return false;
    }
    recent.push(now);
    all.push(now);
    seen.set(k, recent);
    return true;
  };
}
const sharedChallengeLimiter = challengeLimiter();

const defaultL402Deps = (): L402Deps => ({
  config: () => l402Config(),
  priceSats: (key) => l402PriceSats(key),
  fetchInvoice,
  now: () => Math.floor(Date.now() / 1000),
  log: (line) => console.log(line),
  store: () => l402DeliveryStore(),
  allowChallenge: sharedChallengeLimiter,
  note: (e) => noteStat(e),
});

const clientIp = (req: NextRequest) =>
  req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

const jsonError = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/**
 * The Lightning (L402) side of a paid route, or null to leave the request to x402.
 *
 * Only a request whose Authorization names L402 / LSAT is handled here, and only while L402 is configured
 * (Lightning address + secret) and the route has a sats price. Without that header nothing changes: the
 * x402 402 is answered as before, and no Lightning invoice is ever created for it.
 *   - `L402` / `LSAT` alone → the challenge. The handler runs first, unpaid: whatever it answers with an
 *     error status (no data: 404, a bad code: 400, …) is returned as is, free, before any invoice exists.
 *     Only a deliverable resource gets an invoice (by LNURL-pay, checked) and a macaroon bound to its
 *     payment hash, this exact path and a 7-day expiry.
 *   - `L402 <macaroon>:<preimage>` → served if the macaroon's HMAC, sha256(preimage) == its payment hash,
 *     the path and the expiry all hold; 401 otherwise (402 is only for the first, credential-less ask).
 *     The same credential on the same path within the 7 days is served again at no charge.
 */
async function serveL402(req: NextRequest, handler: Handler, key: L402PriceKey, deps: L402Deps): Promise<NextResponse | null> {
  const auth = parseL402Authorization(req.headers.get("authorization"));
  if (auth.kind === "none") return null;
  const config = deps.config();
  const sats = deps.priceSats(key);
  const store = deps.store();
  if (!config || !sats || !store) return null;
  const u = new URL(req.url);
  const path = `${u.pathname}${u.search}`;

  if (auth.kind === "malformed") {
    return jsonError(401, { error: "invalid_l402", message: `L402 credential rejected: ${auth.reason}` });
  }
  if (auth.kind === "credential") {
    const v = verifyCredential({ secret: config.secret, macaroon: auth.macaroon, preimage: auth.preimage, path, now: deps.now() });
    if (!v.ok) {
      deps.log(`[l402] rejected path=${path}: ${v.reason}`);
      return jsonError(401, { error: "invalid_l402", message: `L402 credential rejected: ${v.reason}` });
    }
    // The first use delivers and records the body; every later use replays that record, so a credential
    // bought for an undated URL (signals/filings: the latest business day) keeps returning what was paid
    // for, not each new day's data.
    let kept;
    let first = false;
    try {
      kept = await store.get(v.paymentHash);
    } catch (e) {
      deps.log(`[l402] store unavailable path=${path}: ${e instanceof Error ? e.message : e}`);
      return jsonError(503, { error: "delivery_unavailable", message: "Retry shortly." }, { "Retry-After": "30" });
    }
    if (!kept) {
      const res = await handler(req);
      if (res.status < 200 || res.status >= 300) {
        deps.log(`[l402] paid but not delivered path=${path} status=${res.status} payment_hash=${v.paymentHash}`);
        return res;
      }
      const body = Buffer.from(await res.arrayBuffer());
      first = true;
      try {
        kept = await store.putIfAbsent(
          v.paymentHash,
          { path, status: res.status, content_type: res.headers.get("content-type") ?? "application/json", body: body.toString("base64"), delivered_at: new Date(deps.now() * 1000).toISOString() },
          Math.max(60, v.validUntil - deps.now() + 86_400),
        );
      } catch (e) {
        // Paid and produced: deliver it anyway. A later refetch re-runs the handler (logged here).
        deps.log(`[l402] could not record delivery path=${path} payment_hash=${v.paymentHash}: ${e instanceof Error ? e.message : e}`);
        deps.note({ kind: "paid", record: { at: new Date(deps.now() * 1000).toISOString(), path, method: "l402", amount: String(sats), unit: "sats", payment_hash: v.paymentHash, user_agent: req.headers.get("user-agent") ?? "" } });
        return new NextResponse(body, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json" } });
      }
    }
    if (kept.path !== path) return jsonError(401, { error: "invalid_l402", message: "L402 credential rejected: path" });
    const at = new Date(deps.now() * 1000).toISOString();
    deps.note(
      first
        ? { kind: "paid", record: { at, path, method: "l402", amount: String(sats), unit: "sats", payment_hash: v.paymentHash, user_agent: req.headers.get("user-agent") ?? "" } }
        : { kind: "refetch", method: "l402", path, at },
    );
    deps.log(`[l402] served path=${path} payment_hash=${v.paymentHash} first=${kept.delivered_at} valid_until=${new Date(v.validUntil * 1000).toISOString()}`);
    return new NextResponse(Buffer.from(kept.body, "base64"), { status: kept.status, headers: { "content-type": kept.content_type } });
  }

  // The challenge. Bounded per client: each one makes an invoice at the Lightning address's provider.
  if (!deps.allowChallenge(clientIp(req), deps.now())) {
    return jsonError(429, { error: "too_many_challenges", message: "Too many Lightning invoices requested. Retry later, or pay with x402." }, { "Retry-After": "600" });
  }
  // No invoice unless its delivery can be recorded: a paid credential is served from that record.
  try {
    await store.check();
  } catch (e) {
    deps.log(`[l402] store unavailable, no invoice path=${path}: ${e instanceof Error ? e.message : e}`);
    return jsonError(
      503,
      { error: "payment_unavailable", message: "Lightning payments cannot be taken right now (nothing was invoiced). Retry later, or pay with x402." },
      { "Retry-After": "300" },
    );
  }
  // Free answers first: nothing is invoiced for a resource we would not deliver.
  const probe = await handler(req);
  if (probe.status < 200 || probe.status >= 300) return probe;
  let invoice;
  try {
    invoice = await deps.fetchInvoice(config.address, sats);
  } catch (e) {
    deps.log(`[l402] invoice unavailable path=${path}: ${e instanceof Error ? e.message : e}`);
    return jsonError(
      503,
      { error: "payment_unavailable", message: "A Lightning invoice could not be obtained right now. Retry shortly, or pay with x402." },
      { "Retry-After": "60" },
    );
  }
  const now = deps.now();
  const validUntil = now + L402_REFETCH_DAYS * 86_400;
  const macaroon = mintMacaroon({ secret: config.secret, paymentHash: invoice.decoded.paymentHash, path, validUntil });
  deps.log(
    `[l402] challenge path=${path} sats=${sats} payment_hash=${invoice.decoded.paymentHash} payee=${invoice.decoded.payee} invoice_expires=${new Date(invoice.expiresAt * 1000).toISOString()}`,
  );
  const res = jsonError(402, {
    error: "payment_required",
    l402: {
      invoice: invoice.bolt11,
      macaroon,
      amount_sats: sats,
      payment_hash: invoice.decoded.paymentHash,
      invoice_expires_at: new Date(invoice.expiresAt * 1000).toISOString(),
      path,
      refetch_until: new Date(validUntil * 1000).toISOString(),
      usage: "Pay the invoice, then repeat this request with Authorization: L402 <macaroon>:<hex preimage>.",
    },
  });
  for (const [k, v] of challengeHeaders(macaroon, invoice.bolt11)) res.headers.append(k, v);
  deps.note({ kind: "challenge", path, user_agent: req.headers.get("user-agent") ?? "", at: new Date(now * 1000).toISOString() });
  return res;
}

/**
 * A settle that failed after the handler built the body (the facilitator answered an error, timed out, or left it
 * "pending"). @x402 drops the body and the route used to answer 503 "Nothing was charged", which is not always
 * true: CDP has sent the transaction and then failed (2026-12-11 19:04Z, "settlement_pending … unable to get
 * transaction receipt"), and the buyer's payment landed. Here the chain is read for THIS payment first
 * (lib/settle-recovery):
 *   paid      the body built for this request is delivered as a settled answer (receipts and records follow)
 *   not_paid  null: the caller answers 503 "Nothing was charged", as before
 *   unknown   the body is kept as a pending delivery and 503 payment_checking says how to fetch it later
 * Not a failed settle (a challenge, no payment header, no body built): null.
 */
export async function recoverFailedSettle(
  res: NextResponse,
  req: NextRequest,
  body: NextResponse | undefined,
  requirement: PaymentRequirement | null,
  deps: {
    land?: (p: Pending) => Promise<Landing>;
    keep?: (p: Pending, body: Uint8Array, contentType: string) => Promise<string | null>;
    resource: string;
    /** This payment is held for this URL alone (lib/payment-claims). Without it a landed payment is not delivered now. */
    claimed?: boolean;
  },
): Promise<NextResponse | null> {
  if (!body || !requirement) return null;
  if (res.status < 400 || res.headers.has("PAYMENT-REQUIRED")) return null;
  if ((res.headers.get("content-type") ?? "").includes("text/html")) return null;
  const header = PAYMENT_HEADERS.map((n) => req.headers.get(n)).find(Boolean) ?? null;
  if (!header) return null;
  const leg = accepted(req);
  if (!leg || leg.network !== requirement.network) return null;
  let settle: { transaction?: unknown; errorReason?: unknown } = {};
  const raw = res.headers.get("PAYMENT-RESPONSE");
  if (raw) {
    try {
      settle = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    } catch {
      settle = {};
    }
  }
  const pending = pendingFrom(header, requirement, typeof settle.transaction === "string" && settle.transaction ? settle.transaction : undefined);
  if (!pending) return null;
  const l = await (deps.land ?? landing)(pending).catch((e): Landing => ({ status: "unknown", detail: String(e) }));
  console.error(`[x402] settle failed on ${requirement.network} (${String(settle.errorReason ?? res.status)}); chain says ${l.status}: ${"detail" in l ? l.detail : l.tx}`);
  if (l.status === "not_paid") return null;
  const bytes = new Uint8Array(await body.clone().arrayBuffer());
  // Paid, but not held for this URL: kept for a refetch, where the claim is asked again.
  if (l.status === "unknown" || !deps.claimed) {
    const id = deps.keep ? await deps.keep(pending, bytes, body.headers.get("content-type") ?? "application/json").catch(() => null) : null;
    return toNext(paymentChecking({ paymentId: id, resource: deps.resource, detail: "detail" in l ? l.detail : "the payment is on chain; its claim could not be read" }));
  }
  const out = new NextResponse(Buffer.from(bytes), { status: body.status, headers: body.headers });
  out.headers.set("PAYMENT-RESPONSE", Buffer.from(JSON.stringify({ success: true, transaction: l.tx, network: requirement.network, payer: l.payer })).toString("base64"));
  return out;
}

export function withX402AndInternal(
  handler: Handler,
  routeConfig: RouteConfig,
  server: typeof x402Server = x402Server,
  opts: PaidRouteOptions = {},
): (req: NextRequest) => Promise<NextResponse> {
  // The body each paid request was answered with, kept until its settle is known (recoverPendingEvmSettle).
  const built = new WeakMap<Request, NextResponse>();
  const buildWrapped = (config: RouteConfig) =>
    withX402(
      async (req: NextRequest) => {
        const r = await handler(req);
        if (r.status >= 200 && r.status < 300) built.set(req, r.clone() as NextResponse);
        return r;
      },
      config,
      server,
      undefined,
      undefined,
      // syncFacilitatorOnStart MUST be true. In @x402/next 2.13.0,
      // prepareHttpServer().init() short-circuits when this is false and never
      // calls facilitator.initialize(), so getSupportedKind() returns undefined
      // and buildPaymentRequirements throws "Facilitator does not support exact
      // on eip155:8453" → HTTP 500 on every unpaid request. true fetches the
      // supported kinds on startup and lazily re-syncs per request.
      true, // syncFacilitatorOnStart
    );
  // Built on first use, never ahead of it. @x402/next starts facilitator.initialize() the moment the
  // wrapper is constructed and only awaits it once a request reaches the wrapper. Constructed early (at
  // import, or for the degraded retry below, before withReceipts' own awaits), a failing initialize()
  // rejects with nothing listening: Node's unhandled rejection, and Vercel ends the process (exit 128,
  // 2026-12-11 06:47Z and 06:49Z on /api/edinet/filings). Building it inside the call that awaits it
  // attaches the handler in the same tick.
  const lazy = (config: RouteConfig) => {
    let w: ((req: NextRequest) => Promise<NextResponse>) | null = null;
    return (req: NextRequest) => (w ??= buildWrapped(config))(req);
  };
  const wrapped = lazy(routeConfig);
  // Delivery Receipts on the mainnet routes (lib/receipts withReceipts): a settled 2xx is recorded with
  // the URL paid for and sent with X-Delivery-Receipt, then checked on chain after the response; a
  // request with X-Payment-Refetch never reaches withX402 (no verify/settle) and is served only from the
  // record of that same URL, to the payer who paid for it.
  //
  // A route that also sells in JPYC (Polygon) keeps receipts on both legs: a request paying on Polygon
  // (its payment header says so) is held to the JPYC requirement — the EIP-3009 nonce is the payment id,
  // the signer of the authorization is the payer, and the chain check reads the Polygon transaction.
  // Each leg keeps its own requirement: Solana USDC (the transaction signature is the payment id), and on Base /
  // Polygon the EIP-3009 nonce — the signer of the authorization is the payer, the chain check reads that chain.
  const legs = acceptsOf(routeConfig);
  const multi = legs.length > 1;
  const requirementOf = (leg: PaymentOption | undefined) =>
    server !== x402Server || !leg ? null : String(leg.network).startsWith("solana") ? solanaRequirement({ ...routeConfig, accepts: [leg] }) : multi ? evmRequirement(leg) : null;
  const requirements = new Map(legs.map((l) => [l, requirementOf(l)] as const));
  const paidWith = (wrapped: (req: NextRequest) => Promise<NextResponse>) => (req: NextRequest): Promise<NextResponse> => {
    const leg = legPaidOn(req, legs);
    const charged = leg ? requirements.get(leg) ?? null : null;
    if (!charged) return wrapped(req).then((r) => asPaymentUnavailable(r, routeConfig, req));
    const u = new URL(req.url);
    const resource = `${PUBLIC_BASE_URL}${u.pathname}${u.search}`;
    const deps = (opts.receiptDeps ?? defaultReceiptDeps)();
    return withReceipts(deps, {
      paywalled: async (r, ctx) => {
        const nreq = asNext(r);
        const res = await wrapped(nreq);
        // A failed settle: read the chain before saying "nothing was charged" (lib/settle-recovery).
        const recovered = await recoverFailedSettle(res, nreq, built.get(nreq), charged, {
          land: deps.land,
          resource,
          claimed: ctx.claimed,
          keep:
            deps.storeKind === "none"
              ? undefined
              : async (p, bytes, contentType) => {
                  // An authorization valid for long is not kept (it could stay "not known" for days).
                  if (p.kind === "evm" && p.valid_before - p.created_at > MAX_PENDING_VALIDITY_S) return null;
                  const rec = pendingRecord({ pending: p, resource, body: bytes, contentType, now: deps.now?.() ?? new Date() });
                  // Never over another record (a nonce is the signer's choice): only where there is none.
                  if (await deps.seller.store.get(rec.payment_id)) return null;
                  await deps.seller.store.put(rec, deps.seller.retentionS);
                  return rec.payment_id;
                },
        });
        return recovered ?? asPaymentUnavailable(res, routeConfig, r);
      },
      resource,
      requirement: charged,
      onDelivered: opts.onDelivered,
    })(req).then(toNext);
  };
  const paid = paidWith(wrapped);
  const note = opts.note ?? ((e: StatEvent) => noteStat(e));
  // The x402 side of the records (lib/pay-stats): a challenge, a settled 2xx, or a Delivery Receipt refetch.
  const observe = (req: NextRequest, res: NextResponse) => {
    if (server !== x402Server) return;
    const u = new URL(req.url);
    const path = `${u.pathname}${u.search}`;
    const at = new Date().toISOString();
    const userAgent = req.headers.get("user-agent") ?? "";
    if (res.status === 402 && res.headers.has("PAYMENT-REQUIRED")) return note({ kind: "challenge", path, user_agent: userAgent, at });
    if (res.status < 200 || res.status >= 300) return;
    const leg = legPaidOn(req, legs);
    const method = leg ? legMethod(leg) : null;
    if (!leg || !method) return;
    // A refetch is a new payment only when it resolved a pending one (it then carries PAYMENT-RESPONSE).
    if (req.headers.get("x-payment-refetch") !== null && !res.headers.has("PAYMENT-RESPONSE")) return note({ kind: "refetch", method, path, at });
    const raw = res.headers.get("PAYMENT-RESPONSE");
    if (!raw) return;
    let settle: { transaction?: unknown; payer?: unknown };
    try {
      settle = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    } catch {
      return;
    }
    const p = leg.price as { amount?: unknown };
    const atomic = typeof p === "object" && p !== null && typeof p.amount === "string" ? p.amount : "";
    note({
      kind: "paid",
      record: {
        at,
        path,
        method,
        amount: atomic ? decimalOf(atomic, method === "polygon-jpyc" ? 18 : 6) : String(leg.price),
        unit: method === "polygon-jpyc" ? "JPYC" : "USDC",
        ...(typeof settle.transaction === "string" ? { tx: settle.transaction } : {}),
        ...(typeof settle.payer === "string" ? { payer: settle.payer } : {}),
        user_agent: userAgent,
      },
    });
  };
  return async (req: NextRequest) => {
    if (req.method === "OPTIONS") return corsPreflight();
    try {
      const internal = isInternalAuthed(req);
      const lightning = !internal && opts.l402 ? await serveL402(req, handler, opts.l402, { ...defaultL402Deps(), ...opts.l402Deps }) : null;
      const res = lightning ?? (internal ? await handler(req) : await paid(req));
      if (!lightning && !internal) {
        try {
          observe(req, res);
        } catch (e) {
          console.error(`[paystats] not observed: ${e instanceof Error ? e.message : e}`);
        }
      }
      // Paid bodies are never cached by a browser or a CDN.
      if (res.status >= 200 && res.status < 300) res.headers.set("Cache-Control", PAID_CACHE_CONTROL);
      return applyCors(res);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "internal server error";

      if (isFacilitatorUnavailable(err)) {
        // One or more facilitators are down (outage, revoked key, exhausted
        // quota). Re-issue the challenge with whatever legs remain verifiable
        // rather than 500-ing a route whose other chain is healthy.
        const live = verifiableAccepts(routeConfig, server);
        const advertised = acceptsOf(routeConfig);
        if (live.length > 0 && live.length < advertised.length) {
          const dropped = advertised
            .filter((leg) => !live.includes(leg))
            .map((leg) => leg.network)
            .join(", ");
          console.warn(
            `[x402] facilitator unavailable for ${dropped} on ${routeConfig.resource ?? "route"} — serving ${live.map((l) => l.network).join(", ")} only`,
          );
          try {
            // Through the same receipts as the full route: the surviving Solana leg keeps them.
            return applyCors(await paidWith(lazy({ ...routeConfig, accepts: live }))(req));
          } catch {
            // Every surviving leg failed too — fall through to 503.
          }
        }
        // Nothing is verifiable: the caller cannot pay right now, and that is
        // a temporary upstream condition, not a bug in their request. 503 +
        // Retry-After tells an agent to come back instead of giving up.
        return applyCors(
          NextResponse.json(
            {
              error: "payment_unavailable",
              message:
                "No payment facilitator is currently reachable; the paid resource cannot be served. Retry shortly.",
            },
            { status: 503, headers: { "Retry-After": "60" } },
          ),
        );
      }

      // Surface a CORS-tagged 500 so browser-based callers can read the
      // failure body. Without this, fetch() reports a generic CORS error
      // and the agent can't tell init failure from a network blip.
      return applyCors(
        NextResponse.json({ error: "internal_error", message }, { status: 500 }),
      );
    }
  };
}

/**
 * Wrap a handler as a FREE public endpoint (no x402 payment): OPTIONS → 204+CORS,
 * every other method → the handler's response with CORS + expose headers, and a
 * CORS-tagged 500 on throw. Use for public track-record surfaces that mirror a
 * free web page. To start charging, swap this for `withPaywall`/`withSolanaOnlyPaywall`.
 */
export function withPublicCors(
  handler: Handler,
): (req: NextRequest) => Promise<NextResponse> {
  return async (req: NextRequest) => {
    if (req.method === "OPTIONS") return corsPreflight();
    try {
      return applyCors(await handler(req));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "internal server error";
      return applyCors(
        NextResponse.json({ error: "internal_error", message }, { status: 500 }),
      );
    }
  };
}

/** Shortcut: build the standard Base+Solana accepts for `price` and wrap. */
export function withPaywall(
  handler: Handler,
  opts: { price: Price; description: string; resourcePath: string },
): (req: NextRequest) => Promise<NextResponse> {
  return withX402AndInternal(
    handler,
    buildRouteConfig(opts.price, opts.description, opts.resourcePath),
  );
}

/**
 * Shortcut: build Solana-ONLY accepts for `price` and wrap. The 402 challenge
 * presents a single Solana USDC accept (no Base leg), forcing callers onto the
 * Solana settlement path. Same internal-bypass + CORS behaviour as withPaywall.
 */
export function withSolanaOnlyPaywall(
  handler: Handler,
  opts: { price: Price; description: string; resourcePath: string } & PaidRouteOptions,
): (req: NextRequest) => Promise<NextResponse> {
  return withX402AndInternal(
    handler,
    buildSolanaOnlyRouteConfig(opts.price, opts.description, opts.resourcePath),
    x402Server,
    { onDelivered: opts.onDelivered, receiptDeps: opts.receiptDeps },
  );
}

/**
 * Guarded shortcut for the micro-priced Solana rail (catalyst, edinet, …):
 * builds a single Solana USDC accept at exactly `units` base units and runs the
 * safety valve (`assertSolanaExactUsdc`) at import time, so the endpoint fails
 * closed if network / mint / amount ever drift. Same internal-bypass + CORS as
 * withPaywall. This is the one wrapper the fixed-price Solana endpoints use.
 */
export function withSolanaUsdcMicroPaywall(
  handler: Handler,
  opts: { units: string; description: string; resourcePath: string; extensions?: Record<string, unknown> },
): (req: NextRequest) => Promise<NextResponse> {
  const rc = buildSolanaOnlyRouteConfig(
    solanaUsdcUnits(opts.units),
    opts.description,
    opts.resourcePath,
  );
  assertSolanaExactUsdc(rc, opts.units); // safety valve: network / mint / == units
  return withX402AndInternal(handler, withExtensions(rc, opts.extensions));
}

/** The route's declared extensions (the Bazaar discovery declaration): carried in the 402, no effect on payment. */
function withExtensions(rc: RouteConfig, extensions?: Record<string, unknown>): RouteConfig {
  return extensions ? { ...rc, extensions } : rc;
}

/** CDP's schema for resource.description in a payment payload (x402ResourceInfo → Description). */
export const CDP_DESCRIPTION_MAX = 500;

/**
 * The route config of withSolanaUsdcMicroPaywall plus a second accept in JPYC on Polygon (0xb04c…, the JPYC
 * gateway's wallet; CDP verifies and settles). Solana USDC stays first. Safety valve at import time.
 */
function solanaUsdcAndJpycConfig(opts: { units: string; jpyc: string; description: string; resourcePath: string; extensions?: Record<string, unknown> }): RouteConfig {
  const rc = buildSolanaOnlyRouteConfig(solanaUsdcUnits(opts.units), opts.description, opts.resourcePath);
  // CDP's verify checks the payload's resource (copied by the buyer from this 402) against its schema:
  // description at most 500 characters. A longer one fails with "'paymentPayload' is invalid: must
  // match one of [x402V2PaymentPayload, x402V1PaymentPayload]" (2026-12-07, reproduced against CDP
  // /verify; 717 characters failed, 500 passed). Fail closed at import rather than in front of a buyer.
  if (opts.description.length > CDP_DESCRIPTION_MAX) {
    throw new Error(`[x402 safety] JPYC route description is ${opts.description.length} characters; CDP accepts at most ${CDP_DESCRIPTION_MAX}`);
  }
  // Every chain: Solana USDC first, then JPYC on Polygon (its index unchanged), then USDC on Base and on Polygon.
  const every: RouteConfig = {
    ...rc,
    mimeType: "application/json",
    accepts: [...acceptsOf(rc), jpycLeg(opts.jpyc), evmUsdcLeg(BASE_NETWORK, opts.units), evmUsdcLeg(POLYGON_NETWORK, opts.units)],
  };
  assertEveryChain(every, opts.units, opts.jpyc);
  return withExtensions(every, opts.extensions);
}

/** withSolanaUsdcMicroPaywall plus the JPYC-on-Polygon accept (solanaUsdcAndJpycConfig). */
export function withSolanaUsdcAndJpycPaywall(
  handler: Handler,
  opts: { units: string; jpyc: string; description: string; resourcePath: string; extensions?: Record<string, unknown>; l402?: L402PriceKey },
): (req: NextRequest) => Promise<NextResponse> {
  return withX402AndInternal(handler, solanaUsdcAndJpycConfig(opts), x402Server, { l402: opts.l402 });
}

/**
 * Shortcut: TESTNET paywall for the MCP "agent pays" demo. Presents a single
 * Base Sepolia (eip155:84532) USDC accept and settles via the public x402.org
 * facilitator — a completely separate stack from the mainnet `withPaywall`
 * above (different network, facilitator, and resource server). Same
 * internal-bypass + CORS behaviour. Use only for demo/testnet endpoints.
 */
export function withTestnetPaywall(
  handler: Handler,
  opts: { price: Price; description: string; resourcePath: string },
): (req: NextRequest) => Promise<NextResponse> {
  return withX402AndInternal(
    handler,
    buildTestnetRouteConfig(opts.price, opts.description, opts.resourcePath),
    x402TestnetServer,
  );
}

/**
 * withSolanaUsdcMicroPaywall for a parameterised route, with the 402 naming
 * the URL actually requested (`resourceOf(req)`, a path such as
 * "/api/neocloud/CRWV?view=full") instead of a ":ticker" template. One route
 * config per distinct resource, built on first use and kept; callers bound the
 * set (an unknown ticker is answered 404 before it reaches here). The safety
 * valve runs on every config built.
 */
export function withSolanaUsdcMicroPaywallAt(
  handler: Handler,
  opts: { units: string; jpyc?: string; description: string; resourceOf: (req: NextRequest) => string; extensions?: Record<string, unknown>; l402?: L402PriceKey },
): (req: NextRequest) => Promise<NextResponse> {
  const build = (resourcePath: string) => {
    // With `jpyc`, the same two accepts as withSolanaUsdcAndJpycPaywall (Solana USDC first, then JPYC on Polygon).
    if (opts.jpyc) return withX402AndInternal(handler, solanaUsdcAndJpycConfig({ ...opts, jpyc: opts.jpyc, resourcePath }), x402Server, { l402: opts.l402 });
    const rc = buildSolanaOnlyRouteConfig(solanaUsdcUnits(opts.units), opts.description, resourcePath);
    assertSolanaExactUsdc(rc, opts.units);
    return withX402AndInternal(handler, withExtensions(rc, opts.extensions), x402Server, { l402: opts.l402 });
  };
  build("/"); // fail closed at import time, as withSolanaUsdcMicroPaywall does
  const byResource = new Map<string, (req: NextRequest) => Promise<NextResponse>>();
  return (req: NextRequest) => {
    const resourcePath = opts.resourceOf(req);
    let wrapped = byResource.get(resourcePath);
    if (!wrapped) byResource.set(resourcePath, (wrapped = build(resourcePath)));
    return wrapped(req);
  };
}
