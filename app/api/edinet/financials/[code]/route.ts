import { NextRequest, NextResponse } from "next/server";
import { withSolanaUsdcMicroPaywall, withPublicCors, corsPreflight } from "@/lib/x402-route";
import { EDINET_PRICE_UNITS } from "@/lib/x402";
import { EDITED_LABEL, PDL_URL, SOURCE_LABEL } from "@/lib/edinet";
import { findLatestAnnualReport, readAnnualReport } from "@/lib/edinet-annual";
import { getCodeList, NAMES_EN_SOURCE } from "@/lib/edinet-codelist";
import { placeOnPage, verifySeries } from "@/lib/edinet-verify";
import { chatRows, sourceColumns, sourceRows } from "@/lib/edinet-financials-layout";
import { financialsText } from "@/lib/edinet-text";
import { normalize, KEYS } from "@/lib/edinet-financials-normalized";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Cold: up to 400 daily lists (shared, cached) and one report's CSV + XBRL.
export const maxDuration = 60;

/**
 * PAID (x402, 0.001 USDC, Solana exact-svm): one listed company's latest 有価証券報告書 from EDINET —
 * 主要な経営指標等の推移 (every numeric item the report carries in that table, consolidated and parent-only, every
 * period it shows) and the income statement's operating profit (current and prior year), each with its element id,
 * Japanese label, the EDINET taxonomy's English label, period, scope, unit and the value as filed (lib/edinet-annual.ts).
 *
 * No 有価証券報告書 in the last 400 days → 404 before any payment.
 */
const SOURCE = "EDINET (Financial Services Agency, Japan)";
const PROCESSED_BY =
  "onchain-stock-data — EDINET API v2 の書類一覧から、その銘柄の最新の有価証券報告書（訂正があれば CSV のある訂正後）を特定し、" +
  "書類取得 API の type=5（CSV）から、EDINET タクソノミが「主要な経営指標等の推移」に置く要素と、損益計算書の営業利益を、" +
  "書類の値のまま並べたもの（換算・四捨五入・推計はしない）。英語は EDINET タクソノミの英語ラベルと EDINET コードリストの英字名だけ。" +
  "期末日は書類の XBRL（type=1）のコンテキストから読む。値は 1 つずつ、書類のインライン XBRL（閲覧画面の HTML）で、同じタグが同じ値で、" +
  "その期の列・その範囲（連結／提出会社）の表にあることを確かめたものだけを返し、label_ja はそのタグが置かれた行の見出し、" +
  "period_heading はその列の見出し（原本の言葉のまま）。確かめられなかった値は返さず not_verified に並べる。";

const NORMALIZED_BY =
  "onchain-stock-data — 最新の有価証券報告書の「主要な経営指標等の推移」と損益計算書の営業利益のうち、書類のインライン XBRL の表の同じ行・同じ期に" +
  "同じ値があると確かめた値だけを、会計基準（日本基準・IFRS・米国基準）によらず同じキーに当てたもの（どの要素をどのキーに当てたかは mapping）。" +
  "金額は円の値を 100 万で割って百万円にしただけ。比率は報告書に載っていればその値、なければここで計算（computed: true と計算式）。株価が要る指標は返さない。モデルは使っていない。";

const TSE_CODE = /^[0-9][0-9A-Z]{3}$/;

function codeOf(req: NextRequest): string {
  const seg = new URL(req.url).pathname.split("/").filter(Boolean);
  return decodeURIComponent(seg[seg.length - 1] ?? "").trim().toUpperCase();
}

const DOC_TYPE = { "120": "有価証券報告書", "130": "訂正有価証券報告書" } as Record<string, string>;

async function handler(req: NextRequest): Promise<NextResponse> {
  const code = codeOf(req);
  try {
    const found = await findLatestAnnualReport(code);
    // Checked before the 402 too; a 4xx here cancels settlement (@x402/next handleSettlement).
    if (!found) return NextResponse.json({ error: "no_annual_report", code, source: SOURCE }, { status: 404 });
    const { report, original } = found;
    const verify = new URL(req.url).searchParams.get("verify") === "ixbrl";
    // The report's own pages are always read: a value is returned only where they confirm it (lib/edinet-verify.ts).
    const [read, names] = await Promise.all([readAnnualReport(report.doc_id, { ixbrl: true }), getCodeList()]);
    // ?verify=ixbrl: each returned value checked against the report's inline XBRL — the tag with the same element id
    // and context, its value, and the row / column headings and table it sits in (lib/edinet-verify.ts). Same price.
    if (verify) {
      const checks = read.facts ? verifySeries([...read.summary_of_business_results, ...read.operating_income], read.facts) : [];
      return NextResponse.json({
        source: SOURCE,
        pipeline: "edinet-financials-verify-v1",
        code,
        doc_id: report.doc_id,
        accounting_standard: read.accounting_standard,
        ixbrl_facts: read.facts?.length ?? null,
        lab_en_files: read.lab_en_files,
        extension_labels_en: [...read.summary_of_business_results, ...read.operating_income]
          .filter((x) => x.extension)
          .map((x) => ({ element_id: x.element_id, label_ja: x.label_ja, label_en: x.label_en })),
        total: checks.length,
        ok: checks.filter((c) => c.ok).length,
        not_ok: checks.filter((c) => !c.ok),
        ok_items: checks.filter((c) => c.ok).map((c) => ({ element_id: c.element_id, scope: c.scope, period_end: c.period_end, value: c.value, label_ja: c.label_ja, row: c.html?.row_heading, column: c.html?.column_heading })),
      });
    }
    if (!read.facts?.length) {
      // Nothing can be checked against the pages: nothing is sold (a 5xx cancels settlement).
      return NextResponse.json({ error: "report_pages_unavailable", code, doc_id: report.doc_id, source: SOURCE }, { status: 502 });
    }
    const summary = placeOnPage(read.summary_of_business_results, read.facts);
    const operating = placeOnPage(read.operating_income, read.facts);
    const entry = report.edinet_code ? names?.entries?.get(report.edinet_code) ?? null : null;
    const pdfUrl = `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${encodeURIComponent(report.doc_id)}.pdf`;
    const company = { code, name_en: entry?.name_en ?? null, name_ja: entry?.name ?? report.filer_name };
    const reportInfo = {
      type: report.doc_type_code === "130" ? "Amended annual securities report" : "Annual securities report",
      type_ja: DOC_TYPE[report.doc_type_code ?? ""] ?? null,
      submitted: report.submit_datetime?.slice(0, 10) ?? null,
      fiscal_year_end: read.fiscal_year_end,
      accounting_standard: read.accounting_standard,
    };
    const sourceBase = {
      provider: SOURCE,
      attribution: SOURCE_LABEL,
      terms: PDL_URL,
      edited: EDITED_LABEL,
      doc_id: report.doc_id,
      url: pdfUrl,
      corrects_doc_id: report.doc_id === original.doc_id ? null : original.doc_id,
      verification: "every value was found on the report's inline XBRL pages: same element and context, same value, under the column of its year, in the table of its scope",
    };
    // ?as_filed=1: every item of the table as the report shows it (the earlier answer).
    if (new URL(req.url).searchParams.get("as_filed") === "1") {
      return NextResponse.json({
        company,
        report: reportInfo,
        key_figures: chatRows(summary.series),
        operating_profit: chatRows(operating.series),
        source: {
          ...sourceBase,
          processed_by: PROCESSED_BY,
          pipeline: "edinet-financials-v3",
          names_en: NAMES_EN_SOURCE,
          labels: "item: the EDINET taxonomy's English label (a filer's own element: its own taxonomy's); item_ja: the row heading as the report words it",
          extension_labels: "an element marked extension is the filer's own; its English label is the filer's (_lab-en.xml)",
          periods: sourceColumns([...summary.series, ...operating.series]),
          elements: [...sourceRows(summary.series), ...sourceRows(operating.series)],
          not_verified: [...summary.not_verified, ...operating.not_verified],
          not_numeric: read.not_numeric,
        },
      });
    }
    const n = normalize([...summary.series, ...operating.series]);
    const payoutGap = (n.ratios.payout_ratio as { not_computed?: string[]; not_computed_reason?: string }).not_computed;
    const body = {
      company,
      report: reportInfo,
      periods: n.periods,
      figures: n.figures,
      ratios: n.ratios,
      notes: [
        "Amounts in JPY millions (the filed yen value / 1,000,000); per-share values in yen; ratios in percent.",
        "Each key is the same for every company whatever its accounting standard; source.mapping names the element used and the row heading it has in the report.",
        "operating_income comes from the income statement, which shows the current and prior year only.",
        "Ratios marked computed: true are calculated here from the values above (formula given); the others are the report's own.",
        "null: the report does not carry the item (e.g. a bank has no net sales), or the value is not shown for that year.",
        ...(payoutGap?.length
          ? [`payout_ratio is null for ${payoutGap.join(", ")}: ${(n.ratios.payout_ratio as { not_computed_reason?: string }).not_computed_reason}.`]
          : []),
      ],
      source: {
        ...sourceBase,
        processed_by: NORMALIZED_BY,
        pipeline: "edinet-financials-v4",
        keys: Object.fromEntries(KEYS.map((k) => [k.key, k.label])),
        mapping: n.mapping,
        as_filed: `/api/edinet/financials/${code}?as_filed=1 returns every item of the table as the report shows it (same price)`,
      },
    };
    return NextResponse.json({ text: financialsText(body as Parameters<typeof financialsText>[0]), ...body });
  } catch (err) {
    return NextResponse.json(
      { error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE },
      { status: 502 },
    );
  }
}

const paidGet = withSolanaUsdcMicroPaywall(handler, {
  units: EDINET_PRICE_UNITS.financials,
  description:
    "One listed Japanese company's latest annual securities report (有価証券報告書) on EDINET (source: EDINET, Financial Services Agency, Japan): every numeric item of its 主要な経営指標等の推移 table (key financial data — net sales or revenue, ordinary profit, profit, net assets, total assets, per-share data, equity ratio, ROE, PER, cash flows, employees, dividends …, consolidated and parent-only, for every period the report shows) and operating profit from the income statement (current and prior year), each with its XBRL element id, Japanese label, the EDINET taxonomy's English label, period end, scope, unit and the value as filed. Read from the report's official CSV (type=5); nothing estimated or translated. No report in the last 400 days → 404, not charged. Settled per call in USDC on Solana (exact-svm).",
  resourcePath: "/api/edinet/financials/:code",
});

/** A malformed code is 400, and a company with no 有価証券報告書 404, before any challenge: nothing is charged. */
export const GET = async (req: NextRequest): Promise<NextResponse> => {
  const code = codeOf(req);
  if (!TSE_CODE.test(code)) {
    return withPublicCors(async () =>
      NextResponse.json({ error: "bad_code", message: "code must be a 4-character TSE code such as 7203 or 593A", code }, { status: 400 }),
    )(req);
  }
  let found: Awaited<ReturnType<typeof findLatestAnnualReport>>;
  try {
    found = await findLatestAnnualReport(code);
  } catch (err) {
    return withPublicCors(async () =>
      NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE }, { status: 502 }),
    )(req);
  }
  if (!found) {
    return withPublicCors(async () =>
      NextResponse.json(
        { error: "no_annual_report", message: "No 有価証券報告書 by this code on EDINET in the last 400 days.", code, source: SOURCE },
        { status: 404 },
      ),
    )(req);
  }
  return paidGet(req);
};

export const OPTIONS = corsPreflight;
