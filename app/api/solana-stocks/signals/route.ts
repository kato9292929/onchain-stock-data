import { NextRequest, NextResponse } from "next/server";
import { later, readPrebuilt, within, writePrebuilt } from "@/lib/prebuilt";
import { PAYMENT_HEADERS } from "@x402jp/delivery-receipt-seller";

const PAID_WAIT_MS = 20_000;
import { OSD_DISCOVERY } from "@/lib/edinet-discovery";
import { withSolanaUsdcMicroPaywallAt, withPublicCors, corsPreflight } from "@/lib/x402-route";
import { US_PRICE } from "@/lib/x402";
import { SEC_SOURCE } from "@/lib/edgar";
import { SecUnavailable } from "@/lib/sec-fetch";
import { getSolanaStocks } from "@/lib/solana-stocks";
import { DayNotAvailable, PIPELINE, SIGNALS_DESCRIPTION as DESCRIPTION, offHoursDay, rulesOut, todayEt, type DayResult } from "@/lib/solana-stocks-signals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Cold cache: one day's search lists plus each candidate filing's header (and a 13D's XML); the work stops at 45 s
// and the call is answered 503 (not charged) so a retry finishes from the cache.
export const maxDuration = 60;

/**
 * PAID (x402: 0.01 USDC on Solana/Base/Polygon or 1.5 JPYC, provisional): of one New York date, the filings on companies
 * with a Solana stock token that EDGAR made public while the US regular session was closed, kept by fixed rules
 * (new 13D, 13D/A up 2 points or more, tender offers, 8-Ks with the listed items) — lib/solana-stocks-signals.ts.
 *
 * Free: a date with none kept (200, empty list), a bad or out-of-calendar date (400), SEC unreachable (502), work not
 * finished in time (503). The 402 also carries the day's counts.
 */


const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateOf(req: NextRequest): { date: string } | { error: NextResponse } {
  const q = new URL(req.url).searchParams.get("date");
  // Required: a payment buys one named date, never "today so far".
  if (!q) return { error: NextResponse.json({ error: "date_required", message: "date=YYYY-MM-DD (New York) is required" }, { status: 400 }) };
  if (!DATE.test(q)) return { error: NextResponse.json({ error: "bad_date", message: "date must be YYYY-MM-DD (New York)", date: q }, { status: 400 }) };
  return { date: q };
}

/** Computed once per date for a while in this instance (today: 10 minutes; earlier dates: a day). */
const days = new Map<string, { at: number; value: Promise<DayResult> }>();
async function computeDay(date: string): Promise<DayResult> {
  const ttl = date >= todayEt(new Date(Date.now() - 2 * 86_400_000)) ? 10 * 60_000 : 86_400_000;
  const hit = days.get(date);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  // Shared by every instance (lib/prebuilt): the GET that answers the 402 computes it, the paid call reads it.
  const key = `osd:usoffhours:v1:${date}`;
  const value = readPrebuilt<{ at: number; day: DayResult }>(key).then(async (hit) => {
    if (hit && hit.day.complete && Date.now() - hit.at < ttl) return hit.day;
    const day = await getSolanaStocks().then((file) => offHoursDay(date, file, new Date()));
    if (day.complete) await writePrebuilt(key, { at: Date.now(), day }, Math.ceil(ttl / 1000));
    return day;
  });
  days.set(date, { at: Date.now(), value });
  value.then((r) => (r.complete ? undefined : days.delete(date)), () => days.delete(date));
  if (days.size > 60) days.delete(days.keys().next().value!);
  return value;
}

const counts = (d: DayResult) => ({ date: d.date, considered: d.considered, in_session: d.in_session, rule_not_met: d.rule_not_met, unreadable: d.unreadable, kept: d.signals.length });

function failure(err: unknown): NextResponse {
  if (err instanceof DayNotAvailable) return NextResponse.json({ error: "date_not_available", message: err.message }, { status: 400 });
  if (err instanceof SecUnavailable) return NextResponse.json({ error: "sec_unavailable", message: err.message, charged: false }, { status: 502 });
  console.error("[solana-stocks/signals]", err);
  return NextResponse.json({ error: "internal_error", message: "This seller failed to build the answer. Nothing was charged." }, { status: 500 });
}

const incomplete = (d: DayResult) =>
  NextResponse.json({ error: "building", message: "Still reading this date's filings. Retry in a minute; nothing was charged.", ...counts(d) }, { status: 503, headers: { "Retry-After": "30" } });

async function paidHandler(req: NextRequest): Promise<NextResponse> {
  const d = dateOf(req);
  if ("error" in d) return d.error;
  let day: DayResult;
  try {
    // A paid call must settle while its payment is still valid (a Solana payment: about a minute from signing).
    const p = computeDay(d.date);
    const got = await within(p, PAID_WAIT_MS);
    if (!got) {
      later(() => p);
      return NextResponse.json({ error: "building", message: "Still reading this date's filings. Retry in a minute; nothing was charged.", date: d.date }, { status: 503, headers: { "Retry-After": "30" } });
    }
    day = got;
  } catch (err) {
    return failure(err);
  }
  if (!day.complete) return incomplete(day);
  // Never sell an empty list: a 4xx cancels settlement.
  if (!day.signals.length) return NextResponse.json({ error: "no_signals", ...counts(day) }, { status: 404 });
  return NextResponse.json({
    source: SEC_SOURCE,
    pipeline: PIPELINE,
    timezone: "America/New_York",
    ...counts(day),
    rules: rulesOut(),
    signals: day.signals,
    left_out: day.left_out,
  });
}

const paid = withSolanaUsdcMicroPaywallAt(paidHandler, {
  units: US_PRICE.signals.units,
  jpyc: US_PRICE.signals.jpyc,
  l402: "us_signals", // also sold over Lightning (L402), lib/l402-prices
  description: DESCRIPTION,
  extensions: OSD_DISCOVERY.solana_stocks_signals(),
  // The payment names the date it buys.
  resourceOf: (req) => {
    const q = new URL(req.url).searchParams.get("date");
    return `/api/solana-stocks/signals?date=${q ?? ""}`;
  },
});

export const GET = async (req: NextRequest): Promise<NextResponse> => {
  const d = dateOf(req);
  if ("error" in d) return withPublicCors(async () => d.error)(req);
  let day: DayResult;
  try {
    const p = computeDay(d.date);
    // A request carrying a payment must reach settle while the payment is valid: bounded like the paid handler.
    const paying = PAYMENT_HEADERS.some((n) => req.headers.get(n));
    const got = paying ? await within(p, PAID_WAIT_MS) : await p;
    if (!got) {
      later(() => p);
      return withPublicCors(async () =>
        NextResponse.json({ error: "building", message: "Still reading this date's filings. Retry in a minute; nothing was charged.", date: d.date }, { status: 503, headers: { "Retry-After": "30" } }),
      )(req);
    }
    day = got;
  } catch (err) {
    return withPublicCors(async () => failure(err))(req);
  }
  if (!day.complete) return withPublicCors(async () => incomplete(day))(req);
  // Nothing kept: answered for free, never charged.
  if (!day.signals.length) {
    return withPublicCors(async () => NextResponse.json({ source: SEC_SOURCE, pipeline: PIPELINE, ...counts(day), rules: rulesOut(), signals: [] }))(req);
  }
  const res = await paid(req);
  // The unpaid 402 also tells the date's counts, for free.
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
    return new NextResponse(JSON.stringify({ ...body, free: { source: SEC_SOURCE, ...counts(day) } }), { status: 402, headers });
  }
  return res;
};

export const OPTIONS = corsPreflight;
