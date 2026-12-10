import { NextRequest, NextResponse } from "next/server";
import {
  withSolanaUsdcAndJpycPaywall,
  withPublicCors,
  corsPreflight,
} from "@/lib/x402-route";
import { PER_CALL_PRICE, PER_CALL_PRICE_JPYC, PUBLIC_BASE_URL } from "@/lib/x402";
import { OSD_DISCOVERY } from "@/lib/edinet-discovery";
import { freeMeta } from "@/lib/free-notice";
import { loadSolanaStocks } from "@/lib/solana-stocks-load";
import {
  PAID_DESCRIPTION,
  classifySolanaStockAccess,
  freeBody,
  fullBody,
} from "@/lib/solana-stocks";
import { cikFor, getSecRecord } from "@/lib/edgar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/solana-stocks/{ticker}            FREE — issuer, Solana mint, next earnings (primary source),
 *                                            condition counts, latest verdict; not investment advice
 * GET /api/solana-stocks/{ticker}?view=full  PAID (x402 per-call, 0.001 USDC on Solana or 0.15 JPYC on Polygon) for an SEC filer —
 *                                            facts only: tokens, next earnings, financials as filed and
 *                                            the SEC filings. No conditions, verdicts or signals (2026-12-07).
 *
 * A ticker that does not file with the SEC has nothing to sell and is answered with the free view, unpaid;
 * an unknown ticker is 404 before any challenge is issued.
 */

function tickerOf(req: NextRequest): string {
  const seg = new URL(req.url).pathname.split("/").filter(Boolean);
  return decodeURIComponent(seg[seg.length - 1] ?? "").toUpperCase();
}

const load = loadSolanaStocks;

const paidGet = withSolanaUsdcAndJpycPaywall(
  async (req: NextRequest) => {
    const { file, rec, today } = await load();
    const ticker = tickerOf(req);
    const body = fullBody(ticker, file, rec, today);
    if (!body) return NextResponse.json({ error: "ticker not found" }, { status: 404 });
    // The company's own SEC filings and XBRL financials (US-listed). If SEC is
    // unreachable the call fails with 502 and is not charged.
    let sec;
    try {
      sec = await getSecRecord(ticker);
    } catch (e) {
      return NextResponse.json({ error: "sec_unavailable", message: e instanceof Error ? e.message : String(e) }, { status: 502 });
    }
    return NextResponse.json({ ...body, sec });
  },
  {
    units: PER_CALL_PRICE.base_units,
    jpyc: PER_CALL_PRICE_JPYC,
    description: PAID_DESCRIPTION,
    extensions: OSD_DISCOVERY.solana_stocks(),
    resourcePath: "/api/solana-stocks/:ticker?view=full",
  },
);

export const GET = async (req: NextRequest): Promise<NextResponse> => {
  if (req.method === "OPTIONS") return corsPreflight();
  const ticker = tickerOf(req);
  const wantsFull = new URL(req.url).searchParams.get("view") === "full";

  let loaded;
  try {
    loaded = await load();
  } catch {
    return withPublicCors(async () =>
      NextResponse.json({ error: "token list unavailable" }, { status: 503 }),
    )(req);
  }
  const { file, rec, today } = loaded;
  const access = classifySolanaStockAccess(ticker, file, rec);

  if (access === "not-found") {
    return withPublicCors(async () =>
      NextResponse.json({ error: "ticker not found", ticker }, { status: 404 }),
    )(req);
  }
  // The paid view is the company's SEC filings and financials: sold only for an SEC filer.
  if (wantsFull) {
    let sec = null;
    try {
      sec = await cikFor(ticker);
    } catch {
      return withPublicCors(async () => NextResponse.json({ error: "sec_unavailable" }, { status: 503 }))(req);
    }
    if (sec) return paidGet(req);
  }

  // Nothing to sell (no SEC filer — an ETF or a non-US listing), or the free view asked for.
  return withPublicCors(async () =>
    NextResponse.json({
      ...freeMeta(file.updated_at ?? null),
      ...freeBody(ticker, file, rec, today),
      // Where the paid view is (Bazaar lists this route without its query): charged only for an SEC filer.
      full: { url: `${PUBLIC_BASE_URL}/api/solana-stocks/${encodeURIComponent(ticker.toUpperCase())}?view=full`, price_usdc: "0.001", network: "solana", scheme: "exact", price_jpyc: "0.15", jpyc_network: "polygon", charged: "SEC filers only" },
    }),
  )(req);
};

export const OPTIONS = corsPreflight;
