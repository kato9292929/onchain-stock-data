/**
 * The normalized financials answer (/api/edinet/financials/{code}), as a function so the per-company digest
 * (/api/edinet/company/{code}) can use the same answer without a second purchase.
 */
import { EDITED_LABEL, PDL_URL, SOURCE_LABEL } from "./edinet";
import { findLatestAnnualReport, readAnnualReport } from "./edinet-annual";
import { getCodeList } from "./edinet-codelist";
import { placeOnPage } from "./edinet-verify";
import { normalize, KEYS } from "./edinet-financials-normalized";
import { fillName } from "./edinet-names";

const SOURCE = "EDINET (Financial Services Agency, Japan)";

export const NORMALIZED_BY =
  "onchain-stock-data — 最新の有価証券報告書の「主要な経営指標等の推移」と損益計算書の営業利益のうち、書類のインライン XBRL の表の同じ行・同じ期に" +
  "同じ値があると確かめた値だけを、会計基準（日本基準・IFRS・米国基準）によらず同じキーに当てたもの（どの要素をどのキーに当てたかは mapping）。" +
  "金額は円の値を 100 万で割って百万円にしただけ。比率は報告書に載っていればその値、なければここで計算（computed: true と計算式）。株価が要る指標は返さない。モデルは使っていない。";

type Series = Parameters<typeof normalize>[0];

export function normalizedBody(a: {
  code: string;
  company: { code: string | null; name_en: string | null; name_ja: string | null };
  report: { type: string; type_ja: string | null; submitted: string | null; fiscal_year_end: string | null; accounting_standard: string | null };
  sourceBase: Record<string, unknown>;
  series: Series;
}) {
  const n = normalize(a.series);
  const payout = n.ratios.payout_ratio as { not_computed?: string[]; not_computed_reason?: string };
  return {
    company: a.company,
    report: a.report,
    periods: n.periods,
    figures: n.figures,
    ratios: n.ratios,
    notes: [
      "Amounts in JPY millions (the filed yen value / 1,000,000); per-share values in yen; ratios in percent.",
      "Each key is the same for every company whatever its accounting standard; source.mapping names the element used and the row heading it has in the report.",
      "operating_income comes from the income statement, which shows the current and prior year only.",
      "Ratios marked computed: true are calculated here from the values above (formula given); the others are the report's own.",
      "null: the report does not carry the item (e.g. a bank has no net sales), or the value is not shown for that year.",
      ...(payout.not_computed?.length ? [`payout_ratio is null for ${payout.not_computed.join(", ")}: ${payout.not_computed_reason}.`] : []),
    ],
    source: {
      ...a.sourceBase,
      processed_by: NORMALIZED_BY,
      pipeline: "edinet-financials-v4",
      keys: Object.fromEntries(KEYS.map((k) => [k.key, k.label])),
      mapping: n.mapping,
      as_filed: `/api/edinet/financials/${a.code}?as_filed=1 returns every item of the table as the report shows it`,
    },
  };
}

/** The normalized financials of a company's latest annual report; null when it has none (or its pages cannot be read). */
export async function financialsFor(code: string) {
  const names = await getCodeList();
  const found = await findLatestAnnualReport(code, { names });
  if (!found) return null;
  const { report, original } = found;
  const read = await readAnnualReport(report.doc_id, { ixbrl: true });
  if (!read.facts?.length) return null;
  const summary = placeOnPage(read.summary_of_business_results, read.facts);
  const operating = placeOnPage(read.operating_income, read.facts);
  const entry = report.edinet_code ? names?.entries?.get(report.edinet_code) ?? null : null;
  return normalizedBody({
    code,
    company: await fillName({ code, name_en: entry?.name_en ?? null, name_ja: entry?.name ?? report.filer_name, edinet_code: report.edinet_code ?? null }, names).then(({ edinet_code: _e, ...c }) => c), // eslint-disable-line @typescript-eslint/no-unused-vars
    report: {
      type: report.doc_type_code === "130" ? "Amended annual securities report" : "Annual securities report",
      type_ja: report.doc_type_code === "130" ? "訂正有価証券報告書" : "有価証券報告書",
      submitted: report.submit_datetime?.slice(0, 10) ?? null,
      fiscal_year_end: read.fiscal_year_end,
      accounting_standard: read.accounting_standard,
    },
    sourceBase: {
      provider: SOURCE,
      attribution: SOURCE_LABEL,
      terms: PDL_URL,
      edited: EDITED_LABEL,
      doc_id: report.doc_id,
      url: `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${encodeURIComponent(report.doc_id)}.pdf`,
      corrects_doc_id: report.doc_id === original.doc_id ? null : original.doc_id,
    },
    series: [...summary.series, ...operating.series],
  });
}
