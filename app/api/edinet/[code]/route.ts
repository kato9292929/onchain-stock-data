import { getCodeList, nameEn, NAMES_EN_SOURCE } from "@/lib/edinet-codelist";
import { EN_NOTE, withEnglish } from "@/lib/edinet-translate";
import { NextRequest, NextResponse } from "next/server";
import { withSolanaUsdcMicroPaywall, withPublicCors, corsPreflight } from "@/lib/x402-route";
import { PER_CALL_PRICE } from "@/lib/x402";
import {
  getLargeHoldings,
  dumpDocElements,
  LARGE_HOLDING_WINDOW_DAYS,
  LARGE_HOLDING_DETAIL_LIMIT,
  SOURCE_LABEL,
  PROCESSED_BY,
} from "@/lib/edinet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Cold cache: the first request of the week scans a window of daily lists +
// downloads one report's CSV. Give it room; warm requests return in ms.
export const maxDuration = 60;

/**
 * PAID (x402 per-call, 0.001 USDC, Solana mainnet exact-svm): one company's
 * 大量保有報告書 time series from EDINET — every 大量保有報告書 (350) and
 * 変更報告書 (code 350) and 訂正 (360) filed on its shares in the window, newest first: who holds
 * (filer), which report, when, the document id and the PDF's API URL.
 *
 * The five newest reports also carry `holding`, read from each report's XBRL
 * (type=1) with the element IDs of the EDINET 大量保有 taxonomy, checked against
 * the FSA's 2026 sample instance (lib/edinet.ts parseLargeHoldingXbrl). A value
 * not in the filing is null; values are never guessed.
 *
 * Terms compliance: every payload carries `source` = "出典：金融庁 EDINET" and
 * `processed_by`. Data is fetched only via the official EDINET API v2; date
 * lists are cached weekly.
 */
/** A TSE code (4 characters, e.g. 7203 / 593A) or the 5-character EDINET form (72030). */
const EDINET_CODE = /^[0-9][0-9A-Z]{3}[0-9]?$/;

function codeOf(req: NextRequest): string {
  // withX402 doesn't forward Next dynamic params — read the last path segment.
  const seg = new URL(req.url).pathname.split("/").filter(Boolean);
  return decodeURIComponent(seg[seg.length - 1] ?? "").trim().toUpperCase();
}

async function handler(req: NextRequest): Promise<NextResponse> {
  const url = new URL(req.url);
  const code = codeOf(req);
  const days = Math.min(
    400,
    Math.max(1, Number(url.searchParams.get("days")) || LARGE_HOLDING_WINDOW_DAYS),
  );

  try {
    const lh = await getLargeHoldings(code, days);

    // Debug: the raw XBRL rows of the newest report, to confirm the holding-ratio
    // element IDs by fact. Unprocessed; same paywall.
    if (url.searchParams.get("debug") === "elements") {
      const newest = lh.filings[0];
      if (!newest) {
        return NextResponse.json({ error: "no_report", code, window_days: days, source: SOURCE_LABEL }, { status: 404 });
      }
      const dump = await dumpDocElements({
        doc_id: newest.doc_id,
        edinet_code: newest.holder_edinet_code,
        sec_code: null,
        filer_name: newest.holder_name,
        doc_description: newest.doc_description,
        doc_type_code: newest.doc_type_code,
        submit_datetime: newest.submit_datetime,
        period_start: null,
        period_end: null,
      });
      return NextResponse.json({ source: SOURCE_LABEL, pipeline: "edinet-large-holdings-v2", debug: true, code, ...dump });
    }

    // Nothing to deliver (unknown code, no own filing in the window, or no
    // large-holding report on it): 404, so the buyer is not charged. A 4xx from
    // the handler cancels settlement (@x402/next handleSettlement).
    if (!lh.issuer_edinet_code || lh.filings.length === 0) {
      return NextResponse.json(
        {
          error: lh.issuer_edinet_code ? "no_large_holding_reports" : "no_disclosure",
          message: lh.issuer_edinet_code
            ? "No 大量保有報告書 / 変更報告書 on this company in the window."
            : "No EDINET filing by this code in the window.",
          code,
          window_days: days,
          source: SOURCE_LABEL,
        },
        { status: 404 },
      );
    }
    const names = await getCodeList();
    const read = lh.filings.filter((f) => f.holding);
    const { groups: holdersEn, status: enStatus } = await withEnglish(read.map((f) => f.holding!.holders));
    const filings = lh.filings.map((f) => {
      const k = read.indexOf(f);
      return {
        ...f,
        holder_name_en: nameEn(names, f.holder_name, f.holder_edinet_code),
        ...(f.holding ? { holding: { ...f.holding, holders: holdersEn[k].map((x) => ({ ...x, name_en: nameEn(names, x.name) })) } } : {}),
      };
    });
    return NextResponse.json({
      source: SOURCE_LABEL,
      processed_by: PROCESSED_BY,
      pipeline: "edinet-large-holdings-v2",
      fetched_via: "EDINET API v2 (documents.json type=2, and type=1 XBRL for the newest reports)",
      cache: "daily lists of the last 3 days refetched every 10 minutes; older lists and each report weekly",
      code,
      sec_code: lh.sec_code,
      issuer_edinet_code: lh.issuer_edinet_code,
      issuer_name: lh.issuer_name,
      issuer_name_en: nameEn(names, lh.issuer_name, lh.issuer_edinet_code),
      names_en_source: NAMES_EN_SOURCE,
      en_note: EN_NOTE,
    en_status: enStatus,
      window_days: days,
      count: lh.filings.length,
      // The newest report that could be read: who, what share, and how it moved.
      latest: (() => {
        const f = filings.find((x) => x.holding);
        return f && f.holding
          ? {
              submit_datetime: f.submit_datetime,
              kind: f.kind,
              holder_name: f.holder_name,
              holder_name_en: f.holder_name_en,
              ratio_pct: f.holding.ratio_pct,
              ratio_last_report_pct: f.holding.ratio_last_report_pct,
              change_pt: f.holding.change_pt,
              purpose: f.holding.holders[0]?.purpose ?? null,
              doc_id: f.doc_id,
            }
          : null;
      })(),
      filings,
      holding_read: lh.filings.filter((x) => x.holding).length,
      note: `The ${LARGE_HOLDING_DETAIL_LIMIT} newest reports carry \`holding\`, read from the report's XBRL (EDINET 大量保有 taxonomy): ratio and the previous report's ratio in %, change in points, shares held / outstanding, base date, reason, and each holder's ratio, shares, purpose and important proposals. A value not in the filing is null; nothing is inferred.`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "edinet error";
    return NextResponse.json(
      { error: "edinet_unavailable", message, source: SOURCE_LABEL },
      { status: 502 },
    );
  }
}

const paidGet = withSolanaUsdcMicroPaywall(handler, {
  units: PER_CALL_PRICE.base_units,
  // What the 402 challenge shows a buyer: keep it in step with the response.
  description:
    "One company's 大量保有報告書 time series from EDINET (出典：金融庁 EDINET): every 大量保有報告書 and 変更報告書 (EDINET code 350) and 訂正 (360) on its shares in the last 180 days — holder, report type, submission datetime, document id — and, for the newest five, what each report says: holding ratio (%), the previous ratio and the change in points, shares held, purpose of holding and each joint holder's share. Settled per call in USDC on Solana (exact-svm).",
  resourcePath: "/api/edinet/:code",
});

/** A malformed code is 400 before any challenge: nothing is verified or settled. */
export const GET = async (req: NextRequest): Promise<NextResponse> => {
  if (req.method === "OPTIONS") return corsPreflight();
  const code = codeOf(req);
  if (!EDINET_CODE.test(code)) {
    return withPublicCors(async () =>
      NextResponse.json(
        { error: "bad_code", message: "code must be a TSE code such as 7203 or 593A (or its 5-character EDINET form)", code },
        { status: 400 },
      ),
    )(req);
  }
  return paidGet(req);
};

export const OPTIONS = corsPreflight;
