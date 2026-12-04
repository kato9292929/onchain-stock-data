import { NextRequest, NextResponse } from "next/server";
import { withSolanaUsdcMicroPaywallAt, withPublicCors, corsPreflight } from "@/lib/x402-route";
import { EDINET_PRICE_UNITS } from "@/lib/x402";
import { getDocumentsForDate, SOURCE_LABEL, EDITED_LABEL } from "@/lib/edinet";
import { latestBusinessDay } from "@/lib/edinet-signals-day";
import { classifyFilings } from "@/lib/edinet-filings";
import { getCodeList, NAMES_EN_SOURCE } from "@/lib/edinet-codelist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402, 0.005 USDC, Solana exact-svm): every document filed on EDINET on one day, by kind
 * (docs/work-orders/edinet-percall.md #1) — 有報・半期, 臨時報告書, 自己株券買付状況報告書, 公開買付, 大量保有, … —
 * each with its company (English name from EDINET's code list), type, time, document id, parent document and PDF URL,
 * and where OSD reads it in full (`detail_url`).
 *
 * Free: the 402 carries the day's total and the count of each kind. A day with no documents is answered 200 with
 * an empty list and is not charged.
 */
const PROCESSED_BY =
  "onchain-stock-data — EDINET API v2 の書類一覧（documents.json type=2）から、その日に提出された書類（取下げを除く）を" +
  "書類種別コードごとに分け、EDINET コードリストの英字名を並べたもの。書類の中身は読んでいない（原本は改変していない）。";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function dayFor(req: NextRequest): Promise<{ date: string } | { error: NextResponse }> {
  const q = new URL(req.url).searchParams.get("date");
  if (q && !DATE.test(q)) {
    return { error: NextResponse.json({ error: "bad_date", message: "date must be YYYY-MM-DD", date: q }, { status: 400 }) };
  }
  let date: string | null;
  try {
    date = q ?? (await latestBusinessDay());
  } catch (err) {
    return { error: NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 }) };
  }
  if (!date) return { error: NextResponse.json({ error: "no_business_day", message: "No EDINET documents in the last 10 days.", source: SOURCE_LABEL }, { status: 404 }) };
  return { date };
}

async function computeDay(date: string) {
  return classifyFilings(date, await getDocumentsForDate(date), await getCodeList());
}

const base = (day: Awaited<ReturnType<typeof computeDay>>) => ({
  source: SOURCE_LABEL,
  edited: EDITED_LABEL,
  processed_by: PROCESSED_BY,
  pipeline: "edinet-filings-v1",
  date: day.date,
  total: day.total,
  by_group: day.by_group,
});

async function paidHandler(req: NextRequest): Promise<NextResponse> {
  const d = await dayFor(req);
  if ("error" in d) return d.error;
  const day = await computeDay(d.date);
  // Never sell an empty list: a 4xx cancels settlement (@x402/next handleSettlement).
  if (!day.total) return NextResponse.json({ error: "no_filings", ...base(day) }, { status: 404 });
  return NextResponse.json({ ...base(day), names_en_source: NAMES_EN_SOURCE, by_type: day.by_type, filings: day.filings });
}

const paid = withSolanaUsdcMicroPaywallAt(paidHandler, {
  units: EDINET_PRICE_UNITS.filings,
  description:
    "Every document filed on EDINET on one day (source: EDINET, PDL1.0), by kind — annual / semi-annual reports, extraordinary reports, share buyback status reports, tender offers, large shareholding reports and the rest — each with the company (and its English name from EDINET's code list), document type, submission time, document id, parent document, PDF URL and, where OSD reads it in full, detail_url. From the EDINET document list only. Settled per call in USDC on Solana (exact-svm).",
  resourceOf: (req) => {
    const q = new URL(req.url).searchParams.get("date");
    return `/api/edinet/filings${q ? `?date=${q}` : ""}`;
  },
});

export const GET = async (req: NextRequest): Promise<NextResponse> => {
  const d = await dayFor(req);
  if ("error" in d) return withPublicCors(async () => d.error)(req);
  let day: Awaited<ReturnType<typeof computeDay>>;
  try {
    day = await computeDay(d.date);
  } catch (err) {
    return withPublicCors(async () =>
      NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 }),
    )(req);
  }
  // No documents (a holiday): answered for free, never charged.
  if (!day.total) return withPublicCors(async () => NextResponse.json({ ...base(day), filings: [] }))(req);
  const res = await paid(req);
  // The unpaid 402 also tells the day's counts, for free.
  if (res.status === 402 && res.headers.has("PAYMENT-REQUIRED")) {
    let body: Record<string, unknown> = {};
    try {
      body = (await res.clone().json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    headers.set("content-type", "application/json");
    return new NextResponse(JSON.stringify({ ...body, free: base(day) }), { status: 402, headers });
  }
  return res;
};

export const OPTIONS = corsPreflight;
