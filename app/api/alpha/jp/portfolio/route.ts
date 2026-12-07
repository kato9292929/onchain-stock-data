import { NextResponse } from "next/server";
import { getJpPortfolioHistory } from "@/lib/data";
import { corsPreflight, withPublicCors } from "@/lib/x402-route";
import { getEarningsDates, nextEarningsOf } from "@/lib/company-record";
import { freeMeta, newest } from "@/lib/free-notice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/alpha/jp/portfolio — FREE (2026-12-07): the Japan weekly selection as last made. The selection is no longer
 * run every week, so the answer always carries `selected_on` (the week it was made) and `last_updated`.
 * Not investment advice. The old path …/current serves the same answer.
 */
const handler = async (): Promise<NextResponse> => {
  const [data, earnings] = await Promise.all([getJpPortfolioHistory(), getEarningsDates()]);
  const today = new Date().toISOString().slice(0, 10);
  const s = data.current;
  return NextResponse.json({
    selected_on: s?.week_of ?? null,
    ...freeMeta(newest(data.updated_at, s?.generated_at)),
    source: data.source,
    selection: s
      ? {
          ...s,
          holdings: s.holdings.map((h) => ({
            ticker: h.ticker,
            company_name: h.company_name,
            weight: h.weight,
            thesis: h.thesis,
            target_date: h.target_date ?? null,
            next_earnings: nextEarningsOf(h.ticker, { earnings }, today),
          })),
        }
      : null,
  });
};

export const GET = withPublicCors(handler);
export const OPTIONS = () => corsPreflight();
