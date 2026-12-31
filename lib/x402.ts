import {
  HTTPFacilitatorClient,
  x402ResourceServer,
} from "@x402/core/server";
import type {
  FacilitatorClient,
  FacilitatorConfig,
  RouteConfig,
} from "@x402/core/server";
import type {
  PaymentPayload,
  PaymentRequirements,
  SettleResponse,
  SupportedResponse,
  ResourceInfo,
  VerifyResponse,
} from "@x402/core/types";
import type { PaymentOption } from "@x402/core/http";
import type { Network, Price } from "@x402/core/types";
import { registerExactEvmScheme } from "@x402/evm/exact/server";
import type { L402PriceKey } from "./l402-prices";
import { registerExactSvmScheme } from "@x402/svm/exact/server";
import { createFacilitatorConfig, facilitator } from "@coinbase/x402";
import {
  createFacilitatorConfig as createPayAIFacilitatorConfig,
} from "@payai/facilitator";

const DEFAULT_BASE_PAY_TO = "0xC67d94504696960bA0f2e7C3FeE703950734c00A";
const DEFAULT_SOLANA_PAY_TO = "4s8XQC2WzRfgH8Xiep7ybnCW11VKRCMwxQF6jknx3VPf";
const DEFAULT_PUBLIC_BASE_URL = "https://osd.x402jp.com";

export const PAY_TO_BASE = (process.env.WALLET_ADDRESS_BASE ??
  DEFAULT_BASE_PAY_TO) as `0x${string}`;

// Solana receive address. SOLANA_RECEIVE_ADDRESS is the canonical Phase-Solana
// env; WALLET_ADDRESS_SOLANA is kept as a backward-compatible fallback.
export const PAY_TO_SOLANA =
  process.env.SOLANA_RECEIVE_ADDRESS ??
  process.env.WALLET_ADDRESS_SOLANA ??
  DEFAULT_SOLANA_PAY_TO;

export const BASE_NETWORK: Network = "eip155:8453";

// Solana network (CAIP-2). Defaults to mainnet-beta. `X402_SOLANA_NETWORK` lets
// a preview deployment advertise devnet (solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1…)
// for the one-shot devnet wiring smoke (§4) without changing production, which
// stays mainnet by default.
export const SOLANA_NETWORK: Network = (process.env.X402_SOLANA_NETWORK ??
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp") as Network;

// USDC contract / mint addresses on each chain. Surfaced in the
// `/.well-known/x402.json` descriptor so directory crawlers (x402scan, Pay.sh)
// can confirm what asset each accept leg settles in without re-deriving from
// `network`.
export const ASSET_BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
// Solana USDC-SPL mint. Mainnet (Circle) is the default — confirmed canonical
// value. `SOLANA_USDC_MINT` overrides it for a devnet preview (Circle devnet
// USDC = 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU).
export const ASSET_SOLANA_USDC =
  process.env.SOLANA_USDC_MINT ??
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// Canonical origin used to build absolute `resource` URLs in v2 accept legs
// and in the discovery JSON. `X402_PUBLIC_BASE_URL` lets a self-hoster point
// the descriptor at their own deployment without code changes.
export const PUBLIC_BASE_URL = (
  process.env.X402_PUBLIC_BASE_URL ?? DEFAULT_PUBLIC_BASE_URL
).replace(/\/$/, "");

export function resourceUrl(pathTemplate: string): string {
  const path = pathTemplate.startsWith("/") ? pathTemplate : `/${pathTemplate}`;
  return `${PUBLIC_BASE_URL}${path}`;
}

/**
 * CDP (Base/EVM) facilitator config — UNCHANGED.
 * Priority: CDP_API_KEY → FACILITATOR_URL → @coinbase/x402 anonymous default.
 * This is the verify/settle path for Base (eip155:8453) and must not change.
 * CDP verifies Base only; Solana is handled by the PayAI client below.
 */
function buildFacilitatorConfig(): FacilitatorConfig {
  const apiKeyId = process.env.CDP_API_KEY_ID;
  const apiKeySecret = process.env.CDP_API_KEY_SECRET;
  if (apiKeyId && apiKeySecret) {
    return createFacilitatorConfig(apiKeyId, apiKeySecret);
  }
  const url = process.env.FACILITATOR_URL;
  if (url && /^https?:\/\//.test(url)) {
    return { url };
  }
  return facilitator;
}

const cdpFacilitatorClient = new HTTPFacilitatorClient(buildFacilitatorConfig());

/**
 * Build the PayAI (Solana) facilitator client, or null if construction fails.
 *
 * Official PayAI wiring (verified against @payai/facilitator@2.4.x types):
 * `createFacilitatorConfig()` returns a FacilitatorConfig pointing at
 * https://facilitator.payai.network with automatic JWT auth when
 * PAYAI_API_KEY_ID / PAYAI_API_KEY_SECRET are set (free tier works without).
 * It is passed to the same HTTPFacilitatorClient the CDP path uses.
 *
 * Wrapped in try/catch so a missing package or a failed config build does not
 * take the whole app down — but it is NOT a silent degrade to CDP: the scoping
 * below gives CDP no claim on Solana, so the paid routes fail loudly instead of
 * being settled by a facilitator that was never meant to serve them.
 */
function buildPayAIFacilitatorClient(): HTTPFacilitatorClient | null {
  try {
    // No key means the shared free lane, where the allowance is pooled by host
    // and client IP — so it is spent by every other merchant on the same pool,
    // not just by us, and nothing warns before it runs out. On 2026-10-08 it
    // ran out mid-settle after ~80 settlements and took every paid route down
    // for a day. Pay As You Go is $0.001 per settlement against revenue of
    // $0.01–0.02 per call, so there is no reason to be on the free lane in
    // production. Said once at boot, because the alternative is finding out
    // from a buyer's log.
    if (!process.env.PAYAI_API_KEY_ID || !process.env.PAYAI_API_KEY_SECRET) {
      console.warn(
        "[x402] PAYAI_API_KEY_ID / PAYAI_API_KEY_SECRET are not set — Solana " +
          "settlement is running on PayAI's shared free tier, whose allowance " +
          "is pooled per host/IP and gives no warning before it is exhausted. " +
          "Paid routes will answer 503 payment_unavailable when it runs out.",
      );
    }
    const config = createPayAIFacilitatorConfig(
      process.env.PAYAI_API_KEY_ID,
      process.env.PAYAI_API_KEY_SECRET,
    );
    return new HTTPFacilitatorClient(config);
  } catch (err) {
    // error, not warn: every paid mainnet route settles on Solana, so losing
    // this client means the paid surface cannot be served. It used to read
    // "Base unaffected", which was true when routes were dual-leg and is not
    // any more. Kept non-fatal so the free/HTML surface still boots, but the
    // paid routes will answer 503 payment_unavailable rather than pretend.
    console.error(
      `[x402] PayAI facilitator unavailable — Solana cannot be verified or settled, ` +
        `so every paid route will return 503 payment_unavailable: ${err}`,
    );
    return null;
  }
}

const payaiFacilitatorClient = buildPayAIFacilitatorClient();

/** True when the PayAI (Solana) facilitator client was constructed. */
export const isPayAISolanaEnabled = payaiFacilitatorClient !== null;

/** A network id belongs to the EVM family (CAIP-2 `eip155:*`, or the v1 alias). */
function isEvmNetwork(network: string): boolean {
  return network === "base" || network.startsWith("eip155:");
}

/** A network id belongs to the Solana family (CAIP-2 `solana:*`, or the v1 alias). */
function isSolanaNetwork(network: string): boolean {
  return network === "solana" || network.startsWith("solana:");
}

/**
 * Restrict a facilitator to the networks we actually want it to serve.
 *
 * `x402ResourceServer.initialize()` asks every client what it supports and
 * keeps the FIRST client that claims a given (version, network, scheme) —
 * `if (!responseNetworkMap.has(kind.scheme))` in @x402/core 2.13.0. That makes
 * the ARRAY ORDER decide who settles each chain, based on whatever each
 * facilitator happens to advertise.
 *
 * That is too implicit to rely on. CDP advertises Solana as well as EVM, so
 * listing it first silently hands it `solana:*` too — and a CDP account past
 * its free tier then fails settlement AFTER the buyer has signed, which
 * surfaces to the buyer as an opaque 402 with an empty body. The previous
 * comment here asserted "CDP verifies Base only"; that was an assumption about
 * getSupported(), never a check.
 *
 * So we state the split in code instead of inferring it from order: CDP serves
 * EVM, PayAI serves Solana, whatever either one claims.
 */
/**
 * The supported-kinds fetch, retried. @x402/core retries it only on 429, and initialize() keeps whatever loaded:
 * one failed fetch at a cold start drops that facilitator's networks for the life of the instance. Seen in
 * production: CDP answered 401 at 2026-12-08 23:20Z and 2026-12-09 07:22Z (JPYC/Polygon dropped, Solana only),
 * and PayAI's TLS handshake was reset at 2026-12-09 07:02Z (that route answered 503). CDP's other fetches with the
 * same key succeeded, so these are transient. Each retry builds fresh auth headers (a new CDP JWT).
 */
export async function getSupportedWithRetry(
  inner: Pick<FacilitatorClient, "getSupported">,
  label: string,
  delaysMs: number[] = [500], // one retry: an unreachable host costs ~10s per connect attempt, so two facilitators stay under maxDuration 60s
): Promise<SupportedResponse> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await inner.getSupported();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt >= delaysMs.length) {
        // @x402/core's own warning does not say which facilitator failed; this line does.
        console.warn(`[x402] ${label} supported-kinds fetch failed after ${attempt + 1} attempts: ${msg.slice(0, 200)}`);
        throw err;
      }
      console.warn(`[x402] ${label} supported-kinds fetch failed (attempt ${attempt + 1}), retrying: ${msg.slice(0, 200)}`);
      await new Promise((r) => setTimeout(r, delaysMs[attempt]));
    }
  }
}

export function scopeToNetworks(
  inner: FacilitatorClient,
  label: string,
  allow: (network: string) => boolean,
): FacilitatorClient {
  return {
    async getSupported(): Promise<SupportedResponse> {
      const supported = await getSupportedWithRetry(inner, label);
      const kinds = supported.kinds.filter((kind) => allow(String(kind.network)));
      const dropped = supported.kinds.length - kinds.length;
      if (dropped > 0) {
        console.info(
          `[x402] ${label} facilitator scoped: ignoring ${dropped} advertised kind(s) outside its assigned networks`,
        );
      }
      return { ...supported, kinds };
    },
    verify(
      paymentPayload: PaymentPayload,
      paymentRequirements: PaymentRequirements,
    ): Promise<VerifyResponse> {
      return inner.verify(paymentPayload, paymentRequirements);
    },
    settle(
      paymentPayload: PaymentPayload,
      paymentRequirements: PaymentRequirements,
    ): Promise<SettleResponse> {
      return inner.settle(paymentPayload, paymentRequirements);
    },
  };
}

/**
 * Facilitator clients, each scoped to its own chain family. Order no longer
 * carries meaning: the scopes do not overlap, so neither client can take the
 * other's networks regardless of what it advertises.
 *
 * If PayAI could not be built, Solana has NO facilitator rather than silently
 * falling through to CDP. That is deliberate: every paid mainnet route is
 * Solana-only, so a missing PayAI client means those routes cannot be served
 * at all. The SDK then reports the network as unsupported, which the route
 * wrapper turns into an explicit 503 `payment_unavailable` + Retry-After —
 * a buyer can act on that, unlike an empty 402 after it has already signed.
 */
const facilitatorClients: FacilitatorClient[] = [
  scopeToNetworks(cdpFacilitatorClient, "CDP", isEvmNetwork),
  ...(payaiFacilitatorClient
    ? [scopeToNetworks(payaiFacilitatorClient, "PayAI", isSolanaNetwork)]
    : []),
];

export const x402Server = new x402ResourceServer(facilitatorClients);
registerExactEvmScheme(x402Server);
registerExactSvmScheme(x402Server);
/**
 * Bazaar declarations are sent as each route builds them (lib/edinet-discovery.ts). @x402/next would otherwise
 * register @x402/extensions' bazaar hook on its own; with OSD's per-route withX402 that hook sees the route as "*"
 * and rewrites the template to ":var1" with no path parameters. Holding the "bazaar" key with no hooks keeps the
 * declaration as written. It touches no payment option, verify or settle step.
 */
x402Server.registerExtension({ key: "bazaar" });

/**
 * The 402's `resource.url` is the URL actually requested, on the public host, path and query included; the
 * route template (/api/edinet/company/:code) stays only in `extensions.bazaar.routeTemplate`. The CDP Bazaar lists
 * resources by the URL it saw paid and templates them itself — Belfort's 402 says …/companies/7203/financials and is
 * listed as …/companies/:id/financials — while OSD's template URLs were accepted ("processing") and never listed.
 * Only `resource` changes: accepts (payTo, amount, network, asset, `extra.resource`), verify, settle and the
 * Delivery Receipt resource (already the actual URL, lib/x402-route.ts) are untouched.
 */
export const SERVICE_NAME_EDINET = "EDINET402 (Onchain Stock Data)";
export const SERVICE_NAME = "Onchain Stock Data";

export function actualResourceInfo(resource: ResourceInfo, requestUrl: string | undefined): ResourceInfo {
  if (!requestUrl) return resource;
  let u: URL;
  try {
    u = new URL(requestUrl);
  } catch {
    return resource;
  }
  return {
    ...resource,
    url: `${PUBLIC_BASE_URL}${u.pathname}${u.search}`,
    mimeType: resource.mimeType || "application/json",
    serviceName: resource.serviceName ?? (u.pathname.startsWith("/api/edinet/") ? SERVICE_NAME_EDINET : SERVICE_NAME),
  };
}

export function reportActualResource(server: x402ResourceServer): void {
  const createPaymentRequired = server.createPaymentRequiredResponse.bind(server);
  server.createPaymentRequiredResponse = async (...args: Parameters<typeof createPaymentRequired>) => {
    const response = await createPaymentRequired(...args);
    // args[4] is the transport context ({ request: HTTPRequestContext }) in @x402/core 2.13.0; without it, unchanged.
    const request = (args[4] as { request?: { adapter?: { getUrl?: () => string } } } | undefined)?.request;
    response.resource = actualResourceInfo(response.resource, request?.adapter?.getUrl?.());
    return response;
  };
}
reportActualResource(x402Server);

/**
 * Why a settle failed, in the facilitator's words. When settle throws, the response @x402/next hands back carries
 * no PAYMENT-RESPONSE, so asPaymentUnavailable (lib/x402-route.ts) could only log "Facilitator receipt: (none)" and
 * the cause of real buyers' failed payments was lost. This only logs (network, status, reason, message on one
 * line); it never recovers, retries or changes the outcome, and logs nothing from the signed payload or the payer.
 */
export function settleFailureLine(network: string | undefined, error: unknown): string {
  const e = error as { name?: string; message?: string; statusCode?: number; errorReason?: string; errorMessage?: string };
  const oneLine = (v: unknown) => String(v).replace(/\s+/g, " ").slice(0, 500);
  const parts = [
    `network=${network ?? "?"}`,
    `error=${e?.name ?? typeof error}`,
    e?.statusCode !== undefined ? `status=${e.statusCode}` : null,
    e?.errorReason ? `reason=${oneLine(e.errorReason)}` : null,
    `message=${oneLine(e?.errorMessage ?? e?.message ?? error)}`,
  ];
  return `[x402] settle failure: ${parts.filter(Boolean).join(" ")}`;
}
x402Server.onSettleFailure(async (ctx) => {
  console.error(settleFailureLine(ctx.requirements?.network, ctx.error));
});

/**
 * Build a v2 RouteConfig that advertises both Base USDC and Solana USDC
 * payment options for the given price. Clients pick whichever they want
 * to settle in.
 *
 * `resourcePath` (e.g. `/api/stocks/:ticker`) is echoed:
 *   - at the top level as `RouteConfig.resource` (since 2026-12-09 the 402's
 *     `resource.url` is replaced by the URL actually requested; see
 *     actualResourceInfo — the template stays in extensions.bazaar.routeTemplate);
 *   - per accept leg as `extra.resource` so spend-map / receipt matchers can
 *     bind a settled payment back to the specific endpoint that priced it,
 *     without needing to re-parse the top-level resource for every leg.
 */
/**
 * Atomic USDC price on Solana. `amount` is base units (USDC has 6 decimals,
 * so 100 = 0.0001 USDC) and `asset` is the SPL mint. Passing this exact
 * AssetAmount as a route price makes the 402 challenge advertise
 * maxAmountRequired="100" verbatim, rather than deriving it from a "$…" string.
 */
export function solanaUsdcUnits(baseUnits: string | number): Price {
  return { amount: String(baseUnits), asset: ASSET_SOLANA_USDC };
}

/**
 * Canonical per-call price for osd's PAID mainnet endpoints
 * (`/api/catalyst/:ticker`, `/api/edinet/:code`): settled `exact` in USDC on
 * Solana. Single source of truth — routes and their descriptors reference these
 * fields and never re-literal the amount, so the price is changed in one place.
 *
 * `base_units` is atomic USDC (6 decimals) → "1000" = 0.001 USDC. Kept above the
 * facilitator's dust floor (a sub-0.001 charge is worth less than sponsored SOL
 * gas, so the facilitator refuses it). The testnet `signal_get` twin
 * (`/api/testnet/signal`, Base Sepolia) prices separately — see
 * `X402_TESTNET_SIGNAL_PRICE` — and is NOT covered by this constant.
 */
export const PER_CALL_PRICE = {
  base_units: "1000",
  usdc: 0.001,
  asset: "USDC",
  network: "solana",
  scheme: "exact",
} as const;

/**
 * A whole theme in one call (every member's catalysts, latest verdicts and
 * Solana mints): 0.01 USDC = 10,000 base units on Solana, exact scheme.
 */
export const THEME_CALL_PRICE = {
  base_units: "10000",
  usdc: 0.01,
  asset: "USDC",
  network: "solana",
  scheme: "exact",
} as const;

/**
 * EDINET per-call prices (docs/work-orders/edinet-percall.md), atomic USDC on Solana (6 decimals):
 * filings 0.005, financials 0.001 (the owner's financials work order, 2026-12-04), tender-offers 0.01, buybacks 0.005, extraordinary 0.005,
 * text 0.005 (/api/edinet/text/{code}?section=: one item of the annual report in English, company's price, the owner 2026-12-28).
 * company 0.005 (one company, every kind, one call: the owner, 2026-12-05).
 */
export const EDINET_PRICE_UNITS = {
  filings: "5000",
  financials: "1000",
  tender_offers: "10000",
  buybacks: "5000",
  extraordinary: "5000",
  text: "5000",
  company: "5000",
} as const;

/**
 * Safety valve for the micro-priced Solana endpoints: assert the built route
 * config charges EXACTLY one Solana USDC accept at `units` base units. Throws
 * at module load (route import) if the network, mint, or amount ever drift —
 * so a misconfigured endpoint fails closed (500 on every request) instead of
 * silently charging the wrong network/asset/amount.
 */
export function assertSolanaExactUsdc(rc: RouteConfig, units: string): void {
  const raw = rc.accepts;
  const accepts: PaymentOption[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  if (accepts.length !== 1) {
    throw new Error(`[x402 safety] expected exactly 1 accept, got ${accepts.length}`);
  }
  const a = accepts[0];
  if (a.network !== SOLANA_NETWORK) {
    throw new Error(`[x402 safety] network must be ${SOLANA_NETWORK}, got ${a.network}`);
  }
  const price = a.price;
  if (
    typeof price !== "object" ||
    price === null ||
    (price as { amount?: unknown }).amount !== units ||
    (price as { asset?: unknown }).asset !== ASSET_SOLANA_USDC
  ) {
    throw new Error(
      `[x402 safety] price must be { amount: "${units}", asset: ${ASSET_SOLANA_USDC} }, got ${JSON.stringify(price)}`,
    );
  }
}

// ── JPYC on Polygon (EIP-3009), the second leg of /api/edinet/company ────────
// The same accept the JPYC gateway (kato9292929/poc-jpyc-x402 src/payment.ts buildRequirements)
// presents, so a buyer that pays there (AgentPay402) pays here unchanged. Verified and settled by
// the CDP facilitator (the EVM-scoped client above; CDP pays the gas), as the gateway does.
export const POLYGON_NETWORK: Network = "eip155:137";
export const ASSET_POLYGON_JPYC = "0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29";
/** Fixed in code, not env: the receiving wallet is the JPYC gateway's, and a typo must not move money. */
export const PAY_TO_POLYGON_JPYC = "0xb04c275C85ddb34CdF1A6f48A4A749f969377a6e";
export const JPYC_EIP712_EXTRA = { name: "JPY Coin", version: "1", assetTransferMethod: "eip3009" } as const;
export const JPYC_MAX_TIMEOUT_SECONDS = 300;

/** JPYC has 18 decimals. "0.75" → "750000000000000000". Decimal strings only, at most 18 places. */
export function jpycAtomic(jpyc: string): string {
  const m = /^(\d+)(?:\.(\d{1,18}))?$/.exec(jpyc);
  if (!m) throw new Error(`[x402] bad JPYC amount ${jpyc}`);
  return (BigInt(m[1]) * 10n ** 18n + BigInt((m[2] ?? "").padEnd(18, "0"))).toString();
}

/**
 * JPYC prices, in JPYC, at one rate for every route: 1 USDC = 150 JPYC (0.005 USDC = 0.75 JPYC, the owner,
 * 2026-12-10). Every paid mainnet route sells in Solana USDC and in JPYC on Polygon (CDP settles the JPYC leg).
 */
export const JPYC_PER_USDC = 150;
export const EDINET_PRICE_JPYC = {
  company: "0.75",
  text: "0.75",
  financials: "0.15",
  large_holdings: "0.15",
  signals: "1.5",
  filings: "0.75",
} as const;
/**
 * The US-disclosure routes for Solana stock tokens (atomic USDC on Solana, JPYC on Polygon), set by the owner on
 * 2026-12-11: the ticker view at EDINET402 company's price (0.005 USDC / 0.75 JPYC), the off-hours signals at
 * EDINET402 signals' (0.01 USDC / 1.5 JPYC).
 */
export const US_PRICE = {
  stock: { units: "5000", usdc: "0.005", jpyc: "0.75" },
  signals: { units: "10000", usdc: "0.01", jpyc: "1.5" },
} as const;
/** The 0.001 USDC per-call routes (neocloud ?view=full, digest). */
export const PER_CALL_PRICE_JPYC = "0.15";

export function jpycLeg(jpyc: string): PaymentOption {
  return {
    scheme: "exact",
    network: POLYGON_NETWORK,
    payTo: PAY_TO_POLYGON_JPYC,
    price: { amount: jpycAtomic(jpyc), asset: ASSET_POLYGON_JPYC, extra: { ...JPYC_EIP712_EXTRA } },
    maxTimeoutSeconds: JPYC_MAX_TIMEOUT_SECONDS,
    // No `extra.resource` (the Solana leg has one): CDP's verify rejected the payload with it
    // ("'paymentPayload' is invalid", 2026-12-07). The gateway's accept, which CDP accepts, has
    // exactly { name, version, assetTransferMethod }.
  };
}

/** True for the JPYC leg (by network and asset). */
export function isJpycLeg(leg: Pick<PaymentOption, "network" | "price">): boolean {
  const p = leg.price as { asset?: unknown } | undefined;
  return leg.network === POLYGON_NETWORK && typeof p === "object" && p !== null && String(p.asset).toLowerCase() === ASSET_POLYGON_JPYC.toLowerCase();
}

/**
 * Safety valve for the Solana USDC + Polygon JPYC route: exactly two accepts — Solana USDC at
 * `units` FIRST (the default client picks accepts[0]), then JPYC at exactly `jpyc` to the gateway's
 * wallet with the JPY Coin EIP-712 domain. Throws at import, so a drift fails closed.
 */
export function assertSolanaUsdcAndJpyc(rc: RouteConfig, units: string, jpyc: string): void {
  const raw = rc.accepts;
  const accepts: PaymentOption[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  if (accepts.length !== 2) throw new Error(`[x402 safety] expected 2 accepts, got ${accepts.length}`);
  assertSolanaExactUsdc({ ...rc, accepts: [accepts[0]] }, units);
  const j = accepts[1];
  const price = j.price as { amount?: unknown; asset?: unknown; extra?: Record<string, unknown> };
  const ok =
    j.scheme === "exact" &&
    j.network === POLYGON_NETWORK &&
    j.payTo === PAY_TO_POLYGON_JPYC &&
    j.maxTimeoutSeconds === JPYC_MAX_TIMEOUT_SECONDS &&
    typeof price === "object" && price !== null &&
    price.asset === ASSET_POLYGON_JPYC &&
    price.amount === jpycAtomic(jpyc) &&
    price.extra?.name === JPYC_EIP712_EXTRA.name &&
    price.extra?.version === JPYC_EIP712_EXTRA.version &&
    price.extra?.assetTransferMethod === JPYC_EIP712_EXTRA.assetTransferMethod &&
    Object.keys(price.extra ?? {}).length === 3 &&
    j.extra === undefined;
  if (!ok) throw new Error(`[x402 safety] JPYC leg must be ${jpyc} JPYC on ${POLYGON_NETWORK} to ${PAY_TO_POLYGON_JPYC}, got ${JSON.stringify(j)}`);
}

// ── USDC on Base and on Polygon (EIP-3009, settled by CDP), the third and fourth legs ─────────────────
// Restored to every paid route on 2026-12-25 (the owner's work order "every paid route on every chain"). Base
// had been withdrawn in 2026-09 because CDP could not settle it (docs/facilitator-design.md §4); CDP has been
// settling the JPYC leg on Polygon since 2026-12-07 with the same account. Both legs stay AFTER Solana USDC
// and JPYC: a client that takes accepts[0] keeps paying on Solana, and JPYC keeps its index.
export const ASSET_POLYGON_USDC = "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359";
/** Circle USDC's EIP-712 domain on Base and on Polygon (FiatTokenV2: name "USD Coin", version "2"). */
export const USDC_EIP712_EXTRA = { name: "USD Coin", version: "2" } as const;
/**
 * Base USDC is received at the owner's Base wallet, fixed in code like the Polygon wallet: a typo in an environment
 * variable must not move money (PAY_TO_BASE still reads WALLET_ADDRESS_BASE, for the unused dual-leg builder).
 */
export const PAY_TO_BASE_USDC = "0xC67d94504696960bA0f2e7C3FeE703950734c00A";
/** Polygon USDC is received where Polygon JPYC is (the JPYC gateway's wallet, fixed in code). */
export const PAY_TO_POLYGON_USDC = PAY_TO_POLYGON_JPYC;
export const EVM_USDC_MAX_TIMEOUT_SECONDS = 300;

export type EvmUsdcNetwork = typeof BASE_NETWORK | typeof POLYGON_NETWORK;
export const evmUsdcAsset = (network: EvmUsdcNetwork) => (network === BASE_NETWORK ? ASSET_BASE_USDC : ASSET_POLYGON_USDC);
export const evmUsdcPayTo = (network: EvmUsdcNetwork) => (network === BASE_NETWORK ? PAY_TO_BASE_USDC : PAY_TO_POLYGON_USDC);

/** USDC on Base or Polygon at `units` (6 decimals), the same atomic amount as the Solana leg. */
export function evmUsdcLeg(network: EvmUsdcNetwork, units: string): PaymentOption {
  return {
    scheme: "exact",
    network,
    payTo: evmUsdcPayTo(network),
    price: { amount: units, asset: evmUsdcAsset(network), extra: { ...USDC_EIP712_EXTRA } },
    maxTimeoutSeconds: EVM_USDC_MAX_TIMEOUT_SECONDS,
    // No `extra.resource`, as on the JPYC leg: CDP's verify rejects a payload carrying it.
  };
}

/** How a leg is paid, for the records and the descriptor. null: none of the five. */
export type PayMethod = "solana-usdc" | "base-usdc" | "polygon-usdc" | "polygon-jpyc" | "l402";
export function legMethod(leg: { network?: unknown; asset?: unknown } | Pick<PaymentOption, "network" | "price">): Exclude<PayMethod, "l402"> | null {
  const network = String((leg as { network?: unknown }).network ?? "");
  const p = (leg as { price?: unknown }).price;
  const asset = String((typeof p === "object" && p !== null ? (p as { asset?: unknown }).asset : (leg as { asset?: unknown }).asset) ?? "").toLowerCase();
  if (network === SOLANA_NETWORK && asset === ASSET_SOLANA_USDC.toLowerCase()) return "solana-usdc";
  if (network === BASE_NETWORK && asset === ASSET_BASE_USDC.toLowerCase()) return "base-usdc";
  if (network === POLYGON_NETWORK && asset === ASSET_POLYGON_USDC.toLowerCase()) return "polygon-usdc";
  if (network === POLYGON_NETWORK && asset === ASSET_POLYGON_JPYC.toLowerCase()) return "polygon-jpyc";
  return null;
}

/**
 * Safety valve for the every-chain route: exactly four accepts, in this order — Solana USDC at `units` (FIRST:
 * the default client picks accepts[0]), JPYC on Polygon at `jpyc`, USDC on Base at `units` to PAY_TO_BASE_USDC, USDC
 * on Polygon at `units` to the JPYC gateway's wallet. Throws at import, so a drift fails closed.
 */
export function assertEveryChain(rc: RouteConfig, units: string, jpyc: string): void {
  const raw = rc.accepts;
  const accepts: PaymentOption[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  if (accepts.length !== 4) throw new Error(`[x402 safety] expected 4 accepts, got ${accepts.length}`);
  assertSolanaUsdcAndJpyc({ ...rc, accepts: accepts.slice(0, 2) }, units, jpyc);
  for (const [i, network] of [[2, BASE_NETWORK], [3, POLYGON_NETWORK]] as const) {
    const l = accepts[i];
    const price = l.price as { amount?: unknown; asset?: unknown; extra?: Record<string, unknown> };
    const ok =
      l.scheme === "exact" &&
      l.network === network &&
      typeof l.payTo === "string" && /^0x[0-9a-fA-F]{40}$/.test(l.payTo) &&
      l.payTo === evmUsdcPayTo(network) &&
      l.maxTimeoutSeconds === EVM_USDC_MAX_TIMEOUT_SECONDS &&
      typeof price === "object" && price !== null &&
      price.asset === evmUsdcAsset(network) &&
      price.amount === units &&
      price.extra?.name === USDC_EIP712_EXTRA.name &&
      price.extra?.version === USDC_EIP712_EXTRA.version &&
      Object.keys(price.extra ?? {}).length === 2 &&
      l.extra === undefined;
    if (!ok) throw new Error(`[x402 safety] USDC leg ${i} must be ${units} on ${network} to ${evmUsdcPayTo(network)}, got ${JSON.stringify(l)}`);
  }
}

/**
 * The ten paid routes and their prices on every chain, for the pages that list them (/docs, the MCP server's
 * instructions). The routes charge from the same constants; the Lightning key is lib/l402-prices'.
 */
export const usdcOf = (units: string) => String(Number(units) / 1e6);
export const PAID_ROUTES: readonly { path: string; usdc: string; jpyc: string; l402: L402PriceKey }[] = [
  { path: "/api/edinet/company/{code}", usdc: usdcOf(EDINET_PRICE_UNITS.company), jpyc: EDINET_PRICE_JPYC.company, l402: "company" },
  { path: "/api/edinet/text/{code}?section=issues|risks|mdna", usdc: usdcOf(EDINET_PRICE_UNITS.text), jpyc: EDINET_PRICE_JPYC.text, l402: "text" },
  { path: "/api/edinet/financials/{code}", usdc: usdcOf(EDINET_PRICE_UNITS.financials), jpyc: EDINET_PRICE_JPYC.financials, l402: "financials" },
  { path: "/api/edinet/{code}", usdc: String(PER_CALL_PRICE.usdc), jpyc: EDINET_PRICE_JPYC.large_holdings, l402: "large_holdings" },
  { path: "/api/edinet/signals?date=YYYY-MM-DD", usdc: String(THEME_CALL_PRICE.usdc), jpyc: EDINET_PRICE_JPYC.signals, l402: "signals" },
  { path: "/api/edinet/filings?date=YYYY-MM-DD", usdc: usdcOf(EDINET_PRICE_UNITS.filings), jpyc: EDINET_PRICE_JPYC.filings, l402: "filings" },
  { path: "/api/solana-stocks/{ticker}?view=full", usdc: US_PRICE.stock.usdc, jpyc: US_PRICE.stock.jpyc, l402: "us_stock" },
  { path: "/api/solana-stocks/signals?date=YYYY-MM-DD", usdc: US_PRICE.signals.usdc, jpyc: US_PRICE.signals.jpyc, l402: "us_signals" },
  { path: "/api/neocloud/{ticker}?view=full", usdc: String(PER_CALL_PRICE.usdc), jpyc: PER_CALL_PRICE_JPYC, l402: "neocloud" },
  { path: "/api/neocloud/digest?view=full", usdc: String(PER_CALL_PRICE.usdc), jpyc: PER_CALL_PRICE_JPYC, l402: "neocloud_digest" },
];

/** One line per paid route: USDC on Solana, Base or Polygon; JPYC on Polygon; sats over Lightning when offered. */
export function paidRouteLines(sats: (key: L402PriceKey) => number | null): string[] {
  return PAID_ROUTES.map((r) => {
    const s = sats(r.l402);
    return `${r.path}: ${r.usdc} USDC (Solana, Base or Polygon), ${r.jpyc} JPYC (Polygon)${s != null ? `, ${s} sats (Lightning, L402)` : ""}`;
  });
}

export function buildRouteConfig(
  price: Price,
  description: string,
  resourcePath: string,
): RouteConfig {
  const resource = resourceUrl(resourcePath);
  // ORDER IS LOAD-BEARING. @x402/core's default client selector is
  // `(x402Version, accepts) => accepts[0]` (client/index.mjs:31), so any buyer
  // that does not pass its own selector pays on whichever leg we list first —
  // it never "picks the chain it can settle". This config used to put Base
  // first, which is how AA ended up signing Base payments it could not settle
  // once CDP was quota-blocked (the failure looked like an opaque 402 with an
  // empty body, after the signature). Solana leads: it is the rail we actually
  // sell on. If Base is ever restored as a real option, keep the most reliable
  // leg first and revisit this comment.
  const accepts: PaymentOption[] = [
    {
      scheme: "exact",
      network: SOLANA_NETWORK,
      payTo: PAY_TO_SOLANA,
      price,
      extra: { resource },
    },
    {
      scheme: "exact",
      network: BASE_NETWORK,
      payTo: PAY_TO_BASE,
      price,
      extra: { resource },
    },
  ];
  return { accepts, description, resource };
}

/**
 * Build a v2 RouteConfig that advertises ONLY the Solana USDC payment option.
 *
 * Same scheme/network/payTo/extra as the Solana leg of `buildRouteConfig` —
 * the Solana accept is byte-identical; we just omit the Base (EVM) leg. Used
 * by the handful of endpoints (/api/ipo, /api/holders, /api/liquidity) that
 * should be settled on Solana only, so AA cannot pick the Base accept. All
 * other paid endpoints keep the dual-leg `buildRouteConfig`.
 *
 * NOTE (2026-09): every paid mainnet route now uses this Solana-only builder —
 * AA, the only buyer, holds no EVM signer, and advertising a Base leg backed
 * by a quota-blocked facilitator fails AFTER the buyer signs. See
 * docs/facilitator-design.md §4. `buildRouteConfig` is kept for the day Base
 * comes back.
 */
export function buildSolanaOnlyRouteConfig(
  price: Price,
  description: string,
  resourcePath: string,
): RouteConfig {
  const resource = resourceUrl(resourcePath);
  const accepts: PaymentOption[] = [
    {
      scheme: "exact",
      network: SOLANA_NETWORK,
      payTo: PAY_TO_SOLANA,
      price,
      extra: { resource },
    },
  ];
  return { accepts, description, resource };
}

// ── Testnet (Base Sepolia) demo path ──────────────────────────────────────
// A SEPARATE x402 stack for the MCP "agent pays" demo. It never touches the
// mainnet server/config above: different network (eip155:84532), a different
// facilitator (the free public x402.org one, which supports base-sepolia
// exact — verified 2026-08-26), and its own resource server instance. Nothing
// here changes how the production Base/Solana endpoints settle.

/** Base Sepolia CAIP-2 id (testnet). */
export const BASE_SEPOLIA_NETWORK: Network = "eip155:84532";

/** Base Sepolia USDC (Circle testnet mint). */
export const ASSET_BASE_SEPOLIA_USDC =
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

/** Testnet receive address. Defaults to the mainnet Base payTo (same EVM
 * address is valid on Base Sepolia); override with X402_TESTNET_PAY_TO. */
export const PAY_TO_BASE_SEPOLIA = (process.env.X402_TESTNET_PAY_TO ??
  PAY_TO_BASE) as `0x${string}`;

/** Public, keyless facilitator that verifies/settles Base Sepolia exact. */
export const TESTNET_FACILITATOR_URL =
  process.env.X402_TESTNET_FACILITATOR_URL ?? "https://x402.org/facilitator";

const testnetFacilitatorClient = new HTTPFacilitatorClient({
  url: TESTNET_FACILITATOR_URL,
});

/** Dedicated testnet resource server (Base Sepolia only). */
export const x402TestnetServer = new x402ResourceServer([
  testnetFacilitatorClient,
]);
registerExactEvmScheme(x402TestnetServer);
reportActualResource(x402TestnetServer);

/**
 * Build a v2 RouteConfig advertising ONLY the Base Sepolia USDC accept, for
 * the testnet demo endpoints. Same exact scheme as mainnet, different network.
 */
export function buildTestnetRouteConfig(
  price: Price,
  description: string,
  resourcePath: string,
): RouteConfig {
  const resource = resourceUrl(resourcePath);
  const accepts: PaymentOption[] = [
    {
      scheme: "exact",
      network: BASE_SEPOLIA_NETWORK,
      payTo: PAY_TO_BASE_SEPOLIA,
      price,
      extra: { resource },
    },
  ];
  return { accepts, description, resource };
}

/**
 * Internal-auth bypass: callers that present the shared INTERNAL_API_KEY in
 * the `X-Internal-Key` header skip payment entirely. Useful for our own
 * backend / AA agents that already pay for compute another way.
 */
export function isInternalAuthed(req: {
  headers: { get(name: string): string | null };
}): boolean {
  const expected = process.env.INTERNAL_API_KEY;
  if (!expected) return false;
  const provided = req.headers.get("x-internal-key");
  return !!provided && provided === expected;
}
