import { NextRequest, NextResponse } from "next/server";
import { isCronAuthed } from "@/lib/cron-auth";
import { dateRange, ownPayers, readStats, statsStore } from "@/lib/pay-stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/internal/stats?from=YYYY-MM-DD&to=YYYY-MM-DD   (not public: lib/cron-auth)
 *
 * Per UTC day: payments by method (solana-usdc / base-usdc / polygon-usdc / polygon-jpyc / l402) and by route,
 * split into external and own (the payer is in OSD_OWN_PAYERS; L402 has no payer, so it is never "own"), the
 * refetches of earlier payments, the 402s by route, and over the whole range the top 20 User-Agents of the 402s.
 * Each payment's record is included. At most 92 days per call. Read from lib/pay-stats.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!isCronAuthed(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const q = new URL(req.url).searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const from = q.get("from") ?? today;
  const to = q.get("to") ?? from;
  const days = dateRange(from, to);
  if (!days) {
    return NextResponse.json(
      { error: "bad_range", message: "from and to must be UTC dates YYYY-MM-DD, from <= to, at most 92 days apart" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const store = statsStore();
  if (!store) return NextResponse.json({ error: "not_configured", message: "No Upstash on this deployment: nothing is recorded." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  try {
    const stats = await readStats(store, days, ownPayers());
    return NextResponse.json({ from, to, timezone: "UTC", ...stats }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: "stats_unavailable", message: e instanceof Error ? e.message : String(e) }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
