import { NextResponse } from "next/server";
import { EDINET_DESCRIPTIONS, EDINET_KEYWORDS, EDINET_TAGS, SERVICE_NAME } from "@/lib/edinet-discovery";
import { PAID_DESCRIPTION as SOLANA_STOCKS_PAID_DESCRIPTION } from "@/lib/solana-stocks";
import { SIGNALS_DESCRIPTION as SOLANA_STOCKS_SIGNALS_DESCRIPTION } from "@/lib/solana-stocks-signals";
import {
  ASSET_BASE_SEPOLIA_USDC,
  ASSET_SOLANA_USDC,
  BASE_SEPOLIA_NETWORK,
  PAY_TO_BASE_SEPOLIA,
  PAY_TO_SOLANA,
  PER_CALL_PRICE,
  PUBLIC_BASE_URL,
  THEME_CALL_PRICE,
  EDINET_PRICE_UNITS,
  EDINET_PRICE_JPYC,
  PER_CALL_PRICE_JPYC,
  US_PRICE,
  ASSET_POLYGON_JPYC,
  JPYC_EIP712_EXTRA,
  JPYC_MAX_TIMEOUT_SECONDS,
  PAY_TO_POLYGON_JPYC,
  POLYGON_NETWORK,
  jpycAtomic,
  BASE_NETWORK,
  EVM_USDC_MAX_TIMEOUT_SECONDS,
  USDC_EIP712_EXTRA,
  evmUsdcAsset,
  evmUsdcPayTo,
  type EvmUsdcNetwork,
  resourceUrl,
  SOLANA_NETWORK,
} from "@/lib/x402";
import { corsPreflight } from "@/lib/x402-route";
import { L402_REFETCH_DAYS, offeredSats } from "@/lib/l402";
import { type L402PriceKey } from "@/lib/l402-prices";

export const runtime = "nodejs";
export const dynamic = "force-static";

// USDC has 6 decimals on both Base and Solana, so a dollar amount in cents
// maps to the smallest unit by multiplying by 10_000 ($0.01 → 10_000 base
// units). x402 v2 expects `amount` as a string of base units, not USD.
const USDC_DECIMALS = 6;
function usdToBaseUnits(usd: number): string {
  return Math.round(usd * 10 ** USDC_DECIMALS).toString();
}

interface AcceptLeg {
  scheme: "exact";
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  resource: string;
  maxTimeoutSeconds?: number;
  extra?: Record<string, string>;
}

/**
 * The one accept leg every paid mainnet resource offers: USDC-SPL on Solana,
 * settled `exact` through PayAI. `baseUnits` is atomic USDC, taken from the
 * same source the route charges with (`PER_CALL_PRICE` for the per-call
 * endpoints, `usdToBaseUnits` for the $0.01 surface), so the descriptor cannot
 * drift away from what the live 402 asks for.
 *
 * Base (`eip155:8453`) is deliberately not advertised — see
 * docs/facilitator-design.md. `buildRouteConfig` in lib/x402.ts still builds a
 * dual leg, so restoring Base is a one-line change per route plus a leg here.
 */
function solanaOnlyLeg(resourcePath: string, baseUnits: string): AcceptLeg[] {
  return [
    {
      scheme: "exact",
      network: SOLANA_NETWORK,
      amount: baseUnits,
      asset: ASSET_SOLANA_USDC,
      payTo: PAY_TO_SOLANA,
      resource: resourceUrl(resourcePath),
    },
  ];
}

/** The JPYC leg (Polygon, EIP-3009, settled by CDP) — the same values the route's 402 carries. */
function jpycLeg(resourcePath: string, jpyc: string): AcceptLeg {
  return {
    scheme: "exact",
    network: POLYGON_NETWORK,
    amount: jpycAtomic(jpyc),
    asset: ASSET_POLYGON_JPYC,
    payTo: PAY_TO_POLYGON_JPYC,
    resource: resourceUrl(resourcePath),
    maxTimeoutSeconds: JPYC_MAX_TIMEOUT_SECONDS,
    extra: { ...JPYC_EIP712_EXTRA },
  };
}

/** USDC on Base or Polygon (EIP-3009, settled by CDP) — the values the route's 402 carries (lib/x402 evmUsdcLeg). */
function evmUsdcDescriptorLeg(network: EvmUsdcNetwork, resourcePath: string, units: string): AcceptLeg {
  return {
    scheme: "exact",
    network,
    amount: units,
    asset: evmUsdcAsset(network),
    payTo: evmUsdcPayTo(network),
    resource: resourceUrl(resourcePath),
    maxTimeoutSeconds: EVM_USDC_MAX_TIMEOUT_SECONDS,
    extra: { ...USDC_EIP712_EXTRA },
  };
}

/** Every chain a paid route takes, in the 402's order: Solana USDC, JPYC on Polygon, USDC on Base, USDC on Polygon. */
function everyChain(resourcePath: string, units: string, jpyc: string): AcceptLeg[] {
  return [
    ...solanaOnlyLeg(resourcePath, units),
    jpycLeg(resourcePath, jpyc),
    evmUsdcDescriptorLeg(BASE_NETWORK, resourcePath, units),
    evmUsdcDescriptorLeg(POLYGON_NETWORK, resourcePath, units),
  ];
}

/** The $0.01 surface, in atomic USDC. */
const ALPHA_PRICE_UNITS = usdToBaseUnits(0.01);

export function OPTIONS(): NextResponse {
  return corsPreflight();
}

export function GET(): NextResponse {
  const body = {
    version: 2,
    name: "Onchain Stock Data",
    description:
      "Per-company facts for AI agents, paid per call over x402 with no account: Japanese companies' EDINET filings (company details, financials, large shareholding reports, one day's filings) and US / tokenized-stock disclosures (SEC filings, XBRL financials, neocloud numbers). Every paid endpoint takes USDC on Solana (exact, settled by PayAI), USDC on Base or Polygon and JPYC on Polygon (exact EIP-3009, settled by CDP), at 1 USDC = 150 JPYC, and bitcoin over Lightning (L402, see `l402`). Searching, lists and anything with a judgment (selections, conditions, verdicts, themes) is free: the MCP server and the JSON endpoints under `free_endpoints`. Not investment advice.",
    operator: "x402 Inc.",
    region: "APAC",
    base_url: PUBLIC_BASE_URL,
    endpoints: [
      {
        path: "/api/edinet/:code",
        method: "GET",
        description: EDINET_DESCRIPTIONS.large_holdings,
        service_name: SERVICE_NAME,
        tags: EDINET_TAGS,
        keywords: EDINET_KEYWORDS,
        accepts: everyChain("/api/edinet/:code", PER_CALL_PRICE.base_units, EDINET_PRICE_JPYC.large_holdings),
      },
      {
        path: "/api/edinet/signals?date=YYYY-MM-DD",
        method: "GET",
        description: EDINET_DESCRIPTIONS.signals,
        service_name: SERVICE_NAME,
        tags: EDINET_TAGS,
        keywords: EDINET_KEYWORDS,
        accepts: everyChain("/api/edinet/signals", THEME_CALL_PRICE.base_units, EDINET_PRICE_JPYC.signals),
      },
      {
        path: "/api/edinet/company/:code",
        method: "GET",
        description: EDINET_DESCRIPTIONS.company,
        service_name: SERVICE_NAME,
        tags: EDINET_TAGS,
        keywords: EDINET_KEYWORDS,
        accepts: everyChain("/api/edinet/company/:code", EDINET_PRICE_UNITS.company, EDINET_PRICE_JPYC.company),
      },
      {
        path: "/api/edinet/text/:code?section=issues|risks|mdna",
        method: "GET",
        description: EDINET_DESCRIPTIONS.text,
        service_name: SERVICE_NAME,
        tags: EDINET_TAGS,
        keywords: EDINET_KEYWORDS,
        free_list: "/api/edinet/text/:code (no section): the items, their length and whether their English is kept",
        accepts: everyChain("/api/edinet/text/:code", EDINET_PRICE_UNITS.text, EDINET_PRICE_JPYC.text),
      },
      {
        path: "/api/edinet/financials/:code",
        method: "GET",
        description: EDINET_DESCRIPTIONS.financials,
        service_name: SERVICE_NAME,
        tags: EDINET_TAGS,
        keywords: EDINET_KEYWORDS,
        accepts: everyChain("/api/edinet/financials/:code", EDINET_PRICE_UNITS.financials, EDINET_PRICE_JPYC.financials),
      },
      {
        path: "/api/edinet/filings?date=YYYY-MM-DD",
        method: "GET",
        description: EDINET_DESCRIPTIONS.filings,
        service_name: SERVICE_NAME,
        tags: EDINET_TAGS,
        keywords: EDINET_KEYWORDS,
        accepts: everyChain("/api/edinet/filings", EDINET_PRICE_UNITS.filings, EDINET_PRICE_JPYC.filings),
      },
      {
        path: "/api/neocloud/:ticker?view=full",
        method: "GET",
        description:
          "One neocloud company (US 18 / JP 5) in one call: every disclosed number over time — contracted and energized MW, backlog / RPO, revenue and capex guidance, financing, key contracts — each with its filing URL and date (SEC EDGAR / TDnet, no estimates), and its recent filings. 0.001 USDC on Solana/Base/Polygon or 0.15 JPYC. Field reference: /docs.",
        accepts: everyChain("/api/neocloud/:ticker?view=full", PER_CALL_PRICE.base_units, PER_CALL_PRICE_JPYC),
      },
      {
        path: "/api/neocloud/digest?view=full",
        method: "GET",
        description:
          "The last 7 days of neocloud disclosures: each company's filings with URLs, the summaries recorded from them, and every newly recorded number beside the previous one. 0.001 USDC on Solana/Base/Polygon or 0.15 JPYC. Field reference: /docs.",
        accepts: everyChain("/api/neocloud/digest?view=full", PER_CALL_PRICE.base_units, PER_CALL_PRICE_JPYC),
      },
      {
        path: "/api/solana-stocks/:ticker?view=full",
        method: "GET",
        description: SOLANA_STOCKS_PAID_DESCRIPTION,
        accepts: everyChain("/api/solana-stocks/:ticker?view=full", US_PRICE.stock.units, US_PRICE.stock.jpyc),
      },
      {
        path: "/api/solana-stocks/signals?date=YYYY-MM-DD",
        method: "GET",
        description: SOLANA_STOCKS_SIGNALS_DESCRIPTION,
        accepts: everyChain("/api/solana-stocks/signals", US_PRICE.signals.units, US_PRICE.signals.jpyc),
      },
    ],

    // Getting a paid body again, and what a failed settlement answers (lib/refetch-auth, lib/settle-recovery).
    refetch: {
      header: "X-Payment-Refetch: <payment_id> (Solana: the transaction signature; Base / Polygon: the EIP-3009 nonce)",
      proof: "X-Refetch-Signature: <unix seconds>.<signature>, by the wallet that paid (EVM: EIP-191 personal_sign, 0x hex; Solana: ed25519 signMessage, base58 or base64)",
      message: "OSD refetch\nresource: <the full URL paid for>\npayment: <payment_id>\ntime: <unix seconds>",
      max_age_seconds: 300,
      window_days: 8,
      settle_failed: "The chain is read first: paid in full → the body; can never land → 503 payment_unavailable (nothing charged); not known yet → 503 payment_checking with the payment_id to refetch later.",
    },

    // Lightning (L402) for every paid endpoint. Kept out of `endpoints[].accepts` (those are x402
    // legs only, as crawlers read them). A null price means the endpoint is not sold over Lightning yet.
    l402: {
      scheme: "L402",
      also_accepts: "LSAT",
      how: `Opt-in: send 'Authorization: L402' (or 'LSAT') with no value to get a 402 with WWW-Authenticate: L402 macaroon="…", invoice="…". Pay the invoice, then send 'Authorization: L402 <macaroon>:<preimage hex>'. Without an Authorization header the answer is the x402 402 and no invoice is made. Nothing to deliver (unknown code or ticker, no filings) is answered free, before any invoice.`,
      bound_to: `The macaroon is bound to the invoice's payment hash and to the exact path and query; the same credential returns the same delivery again, free, for ${L402_REFETCH_DAYS} days. Another path, a wrong preimage or an expired macaroon is 401.`,
      prices_sats: (
        [
          ["/api/edinet/company/:code", "company"],
          ["/api/edinet/text/:code?section=issues|risks|mdna", "text"],
          ["/api/edinet/financials/:code", "financials"],
          ["/api/edinet/:code", "large_holdings"],
          ["/api/edinet/signals?date=YYYY-MM-DD", "signals"],
          ["/api/edinet/filings?date=YYYY-MM-DD", "filings"],
          ["/api/solana-stocks/:ticker?view=full", "us_stock"],
          ["/api/solana-stocks/signals?date=YYYY-MM-DD", "us_signals"],
          ["/api/neocloud/:ticker?view=full", "neocloud"],
          ["/api/neocloud/digest?view=full", "neocloud_digest"],
        ] as [string, L402PriceKey][]
      ).map(([path, key]) => ({ path, method: "GET", sats: offeredSats(key) })),
    },

    // Unsigned, no payment. Kept out of `endpoints` so a directory crawler
    // iterating payable resources never meets a zero-accept entry.
    free_endpoints: [
      {
        path: "/api/alpha/portfolio",
        method: "GET",
        description: "The US weekly selection as last made, with selected_on and last_updated (the selection is no longer run weekly). Not investment advice.",
        url: resourceUrl("/api/alpha/portfolio"),
      },
      {
        path: "/api/alpha/jp/portfolio",
        method: "GET",
        description: "The Japan weekly selection as last made, with selected_on and last_updated. Not investment advice.",
        url: resourceUrl("/api/alpha/jp/portfolio"),
      },
      {
        path: "/api/alpha/portfolio/scorecard",
        method: "GET",
        description: "How the US selection's dated conditions were judged (hit rate, recent verdicts), with last_updated `as_of` is when the answer was computed, NOT a freshness signal - read last_verdict_at and coverage.unregistered. Not investment advice.",
        url: resourceUrl("/api/alpha/portfolio/scorecard"),
      },
      {
        path: "/api/alpha/jp/scorecard",
        method: "GET",
        description: "How the Japan selection's dated conditions were judged, with last_updated `as_of` is when the answer was computed, NOT a freshness signal - read last_verdict_at and coverage.unregistered. Not investment advice.",
        url: resourceUrl("/api/alpha/jp/scorecard"),
      },
      {
        path: "/api/alpha/jp/catalysts",
        method: "GET",
        description: "Dated conditions on Japanese companies and their verdicts, with last_updated. Not investment advice.",
        url: resourceUrl("/api/alpha/jp/catalysts"),
      },
      {
        path: "/api/catalyst/:ticker",
        method: "GET",
        description: "Every condition set on one company with its verdict and evidence, next earnings, disclosed financials, with last_updated (?view=free for the short view). Not investment advice.",
        url: resourceUrl("/api/catalyst/:ticker"),
      },
      {
        path: "/api/alpha/catalysts/physical-ai",
        method: "GET",
        description:
          "Physical-AI dated-catalyst scoreboard: overall hit-rate, per-article breakdown, and every scorable condition with its current verdict.",
        url: resourceUrl("/api/alpha/catalysts/physical-ai"),
      },
      {
        path: "/api/catalyst",
        method: "GET",
        description:
          "Index of the companies covered by /api/catalyst/{ticker}: ticker, name, sector, and whether researched data exists. Free preview of the paid resource.",
        url: resourceUrl("/api/catalyst"),
      },
      {
        path: "/api/edinet",
        method: "GET",
        description:
          "Descriptor for /api/edinet/{code}: parameters, price, source attribution and what the paid response contains.",
        url: resourceUrl("/api/edinet"),
      },
      {
        path: "/api/neocloud/:ticker",
        method: "GET",
        description:
          "One neocloud company's latest disclosed number per item (contracted / energized MW, backlog, guidance, financing, key contracts), each with its document URL; null where nothing is disclosed. Field reference: /docs.",
        url: resourceUrl("/api/neocloud/:ticker"),
      },
      {
        path: "/api/neocloud/digest",
        method: "GET",
        description: "The neocloud companies with a filing or a newly recorded number in the last 7 days. Field reference: /docs.",
        url: resourceUrl("/api/neocloud/digest"),
      },
      {
        path: "/api/themes",
        method: "GET",
        description: "Every theme: id, name, member count, members with an event in the next 14 days. Field reference: /docs.",
        url: resourceUrl("/api/themes"),
      },
      {
        path: "/api/themes/:theme",
        method: "GET",
        description:
          "One theme's members: ticker, company, next earnings (primary source only), next event date, Solana token yes/no; for neocloud-us / neocloud-jp also each member's latest contracted and energized MW and the theme total. ?view=full adds every member's conditions and verdicts. Carries last_updated; not investment advice. Field reference: /docs.",
        url: resourceUrl("/api/themes/:theme"),
      },
      {
        path: "/api/solana-stocks/:ticker",
        method: "GET",
        description:
          "Tokenized stock on Solana (xStocks / Ondo Global Markets / Backpack), looked up by ticker, token symbol (AAPLx) or Solana mint: resolved (input, matched_by, ticker, CIK, token), issuer, mints, next earnings date (primary source only), condition counts and the latest verdict. Field reference: /docs.",
        url: resourceUrl("/api/solana-stocks/:ticker"),
      },
    ],

    // Remote MCP server. Free and read-only; no payment, no model call.
    mcp: {
      url: resourceUrl("/api/mcp"),
      transport: "streamable-http",
      auth: "none",
      description:
        "Read-only MCP tools, free and unsigned: search and lists (EDINET, SEC, Solana tokenized stocks, themes, conditions and verdicts). Per-company facts are the per-call endpoints above.",
      tools: [
        "search_company",
        "get_company_events",
        "stock_brief",
        "onchain_trending",
        "sunrise_listings",
        "selection_list",
        "large_holdings",
        "large_holding_signals",
        "neocloud_company",
        "neocloud_digest",
        "portfolio_get",
        "themes_list",
        "theme_get",
        "solana_stock_get",
      ],
    },

    // Base Sepolia demo. Deliberately NOT in `endpoints`: it settles in
    // testnet USDC, so listing it as a payable mainnet resource would
    // misrepresent it.
    testnet_endpoints: [
      {
        path: "/api/testnet/signal",
        method: "GET",
        description:
          "Pre-generated signals behind x402, for exercising the 402 -> sign -> 200 loop. TESTNET ONLY — settles in Base Sepolia USDC, not real funds.",
        network: BASE_SEPOLIA_NETWORK,
        asset: ASSET_BASE_SEPOLIA_USDC,
        payTo: PAY_TO_BASE_SEPOLIA,
        price: process.env.X402_TESTNET_SIGNAL_PRICE ?? "$0.05",
        resource: resourceUrl("/api/testnet/signal"),
      },
    ],
  };

  return new NextResponse(JSON.stringify(body, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      // Cacheable: this descriptor only changes on deploy. CDN can hold it
      // for an hour; clients can revalidate on their own cadence.
      "Cache-Control": "public, max-age=300, s-maxage=3600",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
