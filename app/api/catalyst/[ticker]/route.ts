import { NextRequest, NextResponse } from "next/server";
import { withPublicCors, corsPreflight } from "@/lib/x402-route";
import { loadRecords } from "@/lib/solana-stocks-load";
import { catalystAccess, catalystFreeBody, catalystFullBody } from "@/lib/catalyst-body";
import { freeMeta, recordsUpdatedAt } from "@/lib/free-notice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/catalyst/{ticker}            FREE (since 2026-12-07) — every condition set on the company
 *                                       (sectors, Physical AI, US / JP Weekly) with result, evidence,
 *                                       reasoning and history; next earnings from a primary source;
 *                                       financials extracted from the filing (SEC / TDnet XBRL)
 * GET /api/catalyst/{ticker}?view=free  FREE — identity, next earnings, condition counts, latest verdict
 *
 * Both carry last_updated and a not-investment-advice notice. A covered company with no condition yet
 * is answered with the short view. An unknown ticker is 404. Static reads of committed files.
 */

function tickerOf(req: NextRequest): string {
  const seg = new URL(req.url).pathname.split("/").filter(Boolean);
  return decodeURIComponent(seg[seg.length - 1] ?? "").toUpperCase();
}

const today = () => new Date().toISOString().slice(0, 10);

export const GET = async (req: NextRequest): Promise<NextResponse> => {
  if (req.method === "OPTIONS") return corsPreflight();
  const ticker = tickerOf(req);
  const rec = await loadRecords();
  const access = catalystAccess(ticker, rec);
  return withPublicCors(async () => {
    if (access === "not-found") return NextResponse.json({ error: "ticker not found", ticker }, { status: 404 });
    const short = new URL(req.url).searchParams.get("view") === "free" || access !== "paid";
    const body = short ? catalystFreeBody(ticker, rec, today()) : catalystFullBody(ticker, rec, today());
    return NextResponse.json({ ...freeMeta(recordsUpdatedAt(rec)), ...body });
  })(req);
};

export const OPTIONS = corsPreflight;
