import { NextRequest, NextResponse } from "next/server";
import { withPublicCors, corsPreflight } from "@/lib/x402-route";
import { SOURCE_LABEL, PROCESSED_BY, LARGE_HOLDING_WINDOW_DAYS } from "@/lib/edinet";
import { PUBLIC_BASE_URL, ASSET_SOLANA_USDC, PER_CALL_PRICE } from "@/lib/x402";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * FREE index / descriptor for the EDINET per-call endpoint. Mirrors the free
 * /api/catalyst preview: it tells a caller (or a directory crawler) what the
 * paid endpoint costs and how to call it, and carries the same source label so
 * the attribution is visible without paying.
 */
async function handler(_req: NextRequest): Promise<NextResponse> {
  return NextResponse.json({
    source: SOURCE_LABEL,
    processed_by: PROCESSED_BY,
    pipeline: "edinet-large-holdings-v2",
    fetched_via: "EDINET API v2 (documents.json type=2, and type=1 XBRL for the newest reports)",
    cache: "daily lists of the last 3 days refetched every 10 minutes; older lists and each report weekly",
    endpoint: `${PUBLIC_BASE_URL}/api/edinet/{code}`,
    param: "code = 4-digit TSE ticker (→ 5-digit securities code) or a 5-digit securities code",
    query: { days: `report scan window, 1–400 (default ${LARGE_HOLDING_WINDOW_DAYS})` },
    returns:
      "the 大量保有報告書 time series on the company's shares, newest first: every 大量保有報告書 and 変更報告書 (EDINET code 350) and 訂正 (360) — holder_name, holder_edinet_code, kind (initial / change / correction), special_exemption (特例報告: the description, the report's 根拠条文 27条の26, or for a correction the corrected report's, as /api/edinet/signals judges it) with special_basis, submit_datetime, doc_id and the PDF's EDINET API URL. Withdrawn reports are left out. The five newest carry `holding`, read from each report's XBRL (EDINET 大量保有 taxonomy): ratio_pct, ratio_last_report_pct, change_pt, shares_held, shares_outstanding, base_date, filing_requirement_date, reason, and holders[] (name, ratio_pct, shares_held, purpose, important_proposal); `latest` summarises the newest. A value missing from the filing is null. No report in the window → 404, not charged.",
    price: {
      amount_base_units: PER_CALL_PRICE.base_units,
      amount_usdc: PER_CALL_PRICE.usdc,
      asset: ASSET_SOLANA_USDC,
      network: PER_CALL_PRICE.network,
      scheme: PER_CALL_PRICE.scheme,
    },
    example: `${PUBLIC_BASE_URL}/api/edinet/7203`,
  });
}

export const GET = withPublicCors(handler);
export const OPTIONS = corsPreflight;
