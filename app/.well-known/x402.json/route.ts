import { NextResponse } from "next/server";
import { PAID_DESCRIPTION as SOLANA_STOCKS_PAID_DESCRIPTION } from "@/lib/solana-stocks";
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
  ASSET_POLYGON_JPYC,
  JPYC_EIP712_EXTRA,
  JPYC_MAX_TIMEOUT_SECONDS,
  PAY_TO_POLYGON_JPYC,
  POLYGON_NETWORK,
  jpycAtomic,
  resourceUrl,
  SOLANA_NETWORK,
} from "@/lib/x402";
import { corsPreflight } from "@/lib/x402-route";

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
      "Claude-run equity research for AI agents: weekly US/JP portfolios (holdings + verifiable catalysts) and dated-catalyst scoring. Every paid resource settles per call in USDC on Solana (exact, gas sponsored by the facilitator) — $0.01 for the /api/alpha/* surface, 0.001 USDC for the per-company /api/catalyst/{ticker}, /api/edinet/{code} and /api/solana-stocks/{ticker}?view=full lookups. A free, unsigned surface (the MCP server and four JSON endpoints) is listed under `free_endpoints` / `mcp`.",
    operator: "x402 Inc.",
    region: "APAC",
    base_url: PUBLIC_BASE_URL,
    endpoints: [
      {
        path: "/api/alpha/portfolio/current",
        method: "GET",
        description:
          "Claude US Portfolio - current weekly 10-name selection (ticker, weight, thesis).",
        accepts: solanaOnlyLeg("/api/alpha/portfolio/current", ALPHA_PRICE_UNITS),
      },
      {
        path: "/api/alpha/portfolio/scorecard",
        method: "GET",
        description:
          "Claude US Portfolio scorecard - catalyst hit-rate, recent verdicts, and `coverage` (whether every selected week reached the scorer). No returns / benchmark data. `as_of` is when the answer was computed, NOT a freshness signal - read `last_verdict_at` and `coverage.unregistered` for that.",
        accepts: solanaOnlyLeg("/api/alpha/portfolio/scorecard", ALPHA_PRICE_UNITS),
      },
      {
        path: "/api/alpha/jp/portfolio/current",
        method: "GET",
        description:
          "Claude JP Portfolio - current weekly 10-name Japan-equity selection.",
        accepts: solanaOnlyLeg("/api/alpha/jp/portfolio/current", ALPHA_PRICE_UNITS),
      },
      {
        path: "/api/alpha/jp/scorecard",
        method: "GET",
        description:
          "Claude JP Portfolio scorecard - catalyst hit-rate and `coverage` (whether every selected week reached the scorer). No benchmark index. `as_of` is when the answer was computed, NOT a freshness signal - read `last_verdict_at` and `coverage.unregistered` for that.",
        accepts: solanaOnlyLeg("/api/alpha/jp/scorecard", ALPHA_PRICE_UNITS),
      },
      {
        path: "/api/alpha/jp/catalysts",
        method: "GET",
        description: "Claude JP dated catalysts.",
        accepts: solanaOnlyLeg("/api/alpha/jp/catalysts", ALPHA_PRICE_UNITS),
      },
      {
        path: "/api/alpha/catalyst/submit",
        method: "POST",
        description:
          "Submit an external catalyst for Claude verdict scoring. Body: { ticker, catalyst_description, target_date, submitter_contact? }.",
        accepts: solanaOnlyLeg("/api/alpha/catalyst/submit", ALPHA_PRICE_UNITS),
      },
      {
        path: "/api/alpha/catalyst/:catalyst_id/score",
        method: "GET",
        description:
          "Lookup the Claude verdict for a submitted external catalyst (pending|hit|partial|miss|na).",
        accepts: solanaOnlyLeg("/api/alpha/catalyst/:catalyst_id/score", ALPHA_PRICE_UNITS),
      },
      {
        path: "/api/catalyst/:ticker",
        method: "GET",
        description:
          "Per-company record: every condition set on the company (sector themes, neocloud, Physical AI, US / JP Weekly) with question, target date, result, evidence URL, reasoning and history; next earnings date from a primary source; latest disclosed financials from SEC EDGAR / TDnet XBRL with document URLs. A company with no condition returns the free view at no cost (?view=free is always free); an unknown ticker returns 404. Field reference: /docs.",
        accepts: solanaOnlyLeg("/api/catalyst/:ticker", PER_CALL_PRICE.base_units),
      },
      {
        path: "/api/edinet/:code",
        method: "GET",
        description:
          "大量保有報告書 time series for a TSE ticker from EDINET: every 大量保有報告書 and 変更報告書 (EDINET code 350) and 訂正 (360) on its shares in the last 180 days — holder, report type, submit datetime, doc id — and for the newest five the holding ratio (%), previous ratio, change, shares held and purpose, read from each report's XBRL. Settled per call in USDC on Solana.",
        accepts: solanaOnlyLeg("/api/edinet/:code", PER_CALL_PRICE.base_units),
      },
      {
        path: "/api/edinet/signals?date=YYYY-MM-DD",
        method: "GET",
        description:
          "Of one day's 大量保有報告書 / 変更報告書 / 訂正 on EDINET (350 / 360), only the filings a trader acts on: special-regime (特例報告) and dealer-inventory filings left out; kept when newly over 5%, a purpose naming going-private, a tender offer, governance, corporate value, important proposals, a capital alliance or management participation (not a founder's stable holding), or an important proposal filled in, up 2 points or more, or crossing 10% — each with its reasons, the ratio before → after, shares held, and the purpose and important proposal in full. The unpaid 402 carries the day's total and kept counts; a day with none kept is 200 and free. 0.01 USDC.",
        accepts: solanaOnlyLeg("/api/edinet/signals", THEME_CALL_PRICE.base_units),
      },
      {
        path: "/api/edinet/company/:code",
        method: "GET",
        description:
          "Everything in one listed Japanese company's EDINET filings in one call, as one English text plus JSON: the latest annual report's key figures for five years under common keys with ROE, ROA, margins, payout ratio and growth; share buybacks by resolution and month; tender offers by or for it (price, period and its changes, minimum, the subject's opinion, the result); extraordinary reports with their reasons. Read mechanically from the filings; no model. Nothing found → 404, not charged. 0.005 USDC on Solana, or 0.75 JPYC on Polygon.",
        accepts: [
          ...solanaOnlyLeg("/api/edinet/company/:code", EDINET_PRICE_UNITS.company),
          jpycLeg("/api/edinet/company/:code", EDINET_PRICE_JPYC.company),
        ],
      },
      {
        path: "/api/edinet/financials/:code",
        method: "GET",
        description:
          "One listed Japanese company's latest annual securities report (有価証券報告書) on EDINET: its 主要な経営指標等の推移 (key financial data) table — consolidated and parent-only, every period shown — and operating profit from the income statement (current and prior year). Each value is returned only after it is found on the report's own inline XBRL pages with the same value, under the column of its period and in the table of its scope; each series carries its XBRL element id, the row heading as the report words it, the EDINET taxonomy's English label (a filer's own elements: its own taxonomy's), unit, and per period the period end, the column heading and the value as filed. Anything the pages do not confirm is listed in not_verified, not returned. No estimates, no translation. No report in 400 days → 404, not charged. 0.001 USDC.",
        accepts: solanaOnlyLeg("/api/edinet/financials/:code", EDINET_PRICE_UNITS.financials),
      },
      {
        path: "/api/edinet/filings?date=YYYY-MM-DD",
        method: "GET",
        description:
          "Every document filed on EDINET on one day, by kind (annual / semi-annual reports, extraordinary reports, share buyback status reports, tender offers, large shareholding reports, …): company and its English name (EDINET code list), document type, submission time, document id, parent document, PDF URL, and detail_url where OSD reads it in full. The unpaid 402 carries the day's counts; a day with no documents is 200 and free. 0.005 USDC.",
        accepts: solanaOnlyLeg("/api/edinet/filings", EDINET_PRICE_UNITS.filings),
      },
      {
        path: "/api/neocloud/:ticker?view=full",
        method: "GET",
        description:
          "One neocloud company (US 18 / JP 5) in one call: every disclosed number over time — contracted and energized MW, backlog / RPO, revenue and capex guidance, financing, key contracts — each with its filing URL and date (SEC EDGAR / TDnet, no estimates), plus the company's conditions and verdicts and recent filings. 0.001 USDC. Field reference: /docs.",
        accepts: solanaOnlyLeg("/api/neocloud/:ticker?view=full", PER_CALL_PRICE.base_units),
      },
      {
        path: "/api/neocloud/digest?view=full",
        method: "GET",
        description:
          "The last 7 days of neocloud disclosures: each company's filings with URLs, the summaries recorded from them, and every newly recorded number beside the previous one. 0.001 USDC. Field reference: /docs.",
        accepts: solanaOnlyLeg("/api/neocloud/digest?view=full", PER_CALL_PRICE.base_units),
      },
      {
        path: "/api/themes/:theme?view=full",
        method: "GET",
        description:
          "One theme in one call (neocloud US/JP, physical AI US/JP, weekly selections, sector themes such as data centers · power): every member's catalysts with question, target date and structured conditions with the source document, latest verdict with evidence URL, next earnings from a primary source, Solana token mints; for neocloud-us / neocloud-jp also every member's disclosed numbers over time. 0.01 USDC. Field reference: /docs.",
        accepts: solanaOnlyLeg("/api/themes/:theme?view=full", THEME_CALL_PRICE.base_units),
      },
      {
        path: "/api/solana-stocks/:ticker?view=full",
        method: "GET",
        description: SOLANA_STOCKS_PAID_DESCRIPTION,
        accepts: solanaOnlyLeg("/api/solana-stocks/:ticker?view=full", PER_CALL_PRICE.base_units),
      },
    ],

    // Unsigned, no payment. Kept out of `endpoints` so a directory crawler
    // iterating payable resources never meets a zero-accept entry.
    free_endpoints: [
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
          "One theme's members: ticker, company, next earnings (primary source only), next event date, Solana token yes/no; for neocloud-us / neocloud-jp also each member's latest contracted and energized MW and the theme total. Field reference: /docs.",
        url: resourceUrl("/api/themes/:theme"),
      },
      {
        path: "/api/solana-stocks/:ticker",
        method: "GET",
        description:
          "Tokenized stock on Solana (xStocks / Ondo Global Markets): issuer, Solana mint, next earnings date (primary source only), condition counts and the latest verdict. Field reference: /docs.",
        url: resourceUrl("/api/solana-stocks/:ticker"),
      },
    ],

    // Remote MCP server. Free and read-only; no payment, no model call.
    mcp: {
      url: resourceUrl("/api/mcp"),
      transport: "streamable-http",
      auth: "none",
      description:
        "Read-only MCP tools over the same committed research, free and unsigned.",
      tools: ["portfolio_get", "catalysts_list", "scoreboard_get", "signal_get", "solana_stock_get", "themes_list", "theme_get"],
    },

    // Base Sepolia demo. Deliberately NOT in `endpoints`: it settles in
    // testnet USDC, so listing it as a payable mainnet resource would
    // misrepresent it.
    testnet_endpoints: [
      {
        path: "/api/testnet/signal",
        method: "GET",
        description:
          "Paid twin of the free MCP `signal_get` tool, for exercising the 402 -> sign -> 200 loop. TESTNET ONLY — settles in Base Sepolia USDC, not real funds.",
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
