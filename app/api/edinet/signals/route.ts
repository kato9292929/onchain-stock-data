import { NextRequest, NextResponse } from "next/server";
import { withSolanaUsdcMicroPaywallAt, withPublicCors, corsPreflight } from "@/lib/x402-route";
import { THEME_CALL_PRICE } from "@/lib/x402";
import { getDocumentsForDate, SOURCE_LABEL, EDITED_LABEL } from "@/lib/edinet";
import { rulesOut } from "@/lib/edinet-signals";
import { getCodeList, NAMES_EN_SOURCE } from "@/lib/edinet-codelist";
import { classifyDay, latestBusinessDay, signalOut, type SignalDay } from "@/lib/edinet-signals-day";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Cold cache: one day's list (the last 3 days refetched every 10 minutes) plus each report's XBRL (cached weekly).
export const maxDuration = 60;

/**
 * PAID (x402, 0.01 USDC, Solana exact-svm): of one EDINET day's 大量保有報告書 / 変更報告書 / 訂正報告書, only those
 * a trader acts on — special-regime (特例報告) and dealer-inventory filings left out — each with the reasons it was
 * kept, the ratio before → after, and the purpose and 重要提案行為 in full (lib/edinet-signals.ts).
 *
 * Free: the 402 carries the day's total and how many were kept. A day with none kept is answered 200 with an empty
 * list and is not charged.
 */
const PROCESSED_BY =
  "onchain-stock-data — EDINET API v2 の書類一覧から、その日に提出された大量保有報告書・変更報告書（350）と訂正報告書（360）を" +
  "すべて取り出し、各報告書の XBRL から根拠条文・保有割合・保有目的・重要提案行為を読み取り、特例報告と業者の在庫を除いたうえで、" +
  "rules の条件に当たるものだけを返す（原本の開示書類は改変していない。読めない値は null で、推計しない）。";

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

const counts = (day: SignalDay) => {
  const hits = day.filings.filter((f) => f.reasons.length).length;
  return { date: day.date, total: day.total, excluded: day.excluded, unreadable: day.unreadable, hits };
};

/** Computed once per request (each EDINET fetch underneath is cached weekly). */
async function computeDay(date: string) {
  return classifyDay(date, await getDocumentsForDate(date));
}

async function paidHandler(req: NextRequest): Promise<NextResponse> {
  const d = await dayFor(req);
  if ("error" in d) return d.error;
  const day = await computeDay(d.date);
  // Never sell an empty list: a 4xx cancels settlement (@x402/next handleSettlement).
  if (!counts(day).hits) return NextResponse.json({ error: "no_signals", ...counts(day), source: SOURCE_LABEL }, { status: 404 });
  const names = await getCodeList();
  const signals = day.filings.filter((f) => f.reasons.length).map((f) => signalOut(f, names));
  return NextResponse.json({
    source: SOURCE_LABEL,
    edited: EDITED_LABEL,
    processed_by: PROCESSED_BY,
    pipeline: "edinet-large-holding-signals-v1",
    ...counts(day),
    rules: rulesOut(),
    names_en_source: NAMES_EN_SOURCE,
    signals,
    // What was left out or could not be read, so each can be checked against its PDF.
    left_out: day.filings
      .filter((f) => f.excluded || f.read_error)
      .map((f) => ({
        doc_id: f.doc_id,
        holder_name: f.holder_name,
        doc_description: f.doc_description,
        kind: f.kind,
        excluded: f.excluded,
        // What marked it special: the list's description, its own 根拠条文, or (a correction) the corrected report's.
        special_basis: f.special_basis,
        clause: f.clause,
        parent_doc_id: f.parent_doc_id,
        original_clause: f.original_clause,
        read_error: f.read_error ?? null,
      })),
  });
}

const paid = withSolanaUsdcMicroPaywallAt(paidHandler, {
  units: THEME_CALL_PRICE.base_units,
  description:
    "Of one day's 大量保有報告書 / 変更報告書 on EDINET (source: EDINET, PDL1.0), only the filings a trader acts on: special-regime (特例報告) and dealer-inventory filings left out; kept when newly over 5%, a purpose naming going-private, a tender offer, governance, corporate value, important proposals, a capital alliance or management participation (not a founder's stable holding), or an important proposal filled in, up 2 points or more, or crossing 10%. Each with its reasons, the ratio before → after, and the purpose and important proposal in full. Settled per call in USDC on Solana (exact-svm).",
  // The payment names the day it buys.
  resourceOf: (req) => {
    const q = new URL(req.url).searchParams.get("date");
    return `/api/edinet/signals${q ? `?date=${q}` : ""}`;
  },
});

export const GET = async (req: NextRequest): Promise<NextResponse> => {
  const d = await dayFor(req);
  if ("error" in d) return withPublicCors(async () => d.error)(req);
  let day: SignalDay;
  try {
    day = await computeDay(d.date);
  } catch (err) {
    return withPublicCors(async () =>
      NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 }),
    )(req);
  }
  const free = counts(day);
  // Nothing kept: answered for free, never charged.
  if (free.hits === 0) {
    return withPublicCors(async () =>
      NextResponse.json({ source: SOURCE_LABEL, processed_by: PROCESSED_BY, pipeline: "edinet-large-holding-signals-v1", ...free, rules: rulesOut(), signals: [] }),
    )(req);
  }
  const res = await paid(req);
  // The unpaid 402 (it carries the PAYMENT-REQUIRED challenge) also tells the day's counts, for free.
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
    return new NextResponse(JSON.stringify({ ...body, free: { source: SOURCE_LABEL, ...free } }), { status: 402, headers });
  }
  return res;
};

export const OPTIONS = corsPreflight;
