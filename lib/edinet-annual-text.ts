/**
 * The text of three items of a company's latest 有価証券報告書, by paragraph (the owner's work order of 2026-12-28:
 * 有価証券報告書の文章を項目ごとに英語で返す口). Read from the report's inline XBRL (type=1): the TextBlock of each item,
 * as written, as plain text (lib/edinet-ixbrl parseIxText; tables as tab-separated lines). Nothing is summarized.
 *
 * The elements and their labels are the FSA's (EDINET taxonomy 2026, 1e_ElementList.xlsx, sheet 9 = 第三号様式
 * 有価証券報告書, checked 2026-12-28): the standard Japanese label without " [テキストブロック]" and the standard English one.
 */
import { fetchXbrlZip, type EdinetDoc } from "./edinet";
import { findLatestAnnualReport } from "./edinet-annual";
import { getCodeList, type CodeList } from "./edinet-codelist";
import { parseIxText } from "./edinet-ixbrl";
import { fillName } from "./edinet-names";

export const TEXT_SECTIONS = {
  issues: {
    element: "jpcrp_cor:BusinessPolicyBusinessEnvironmentIssuesToAddressEtcTextBlock",
    label_ja: "経営方針、経営環境及び対処すべき課題等",
    label_en: "Management policy, business environment, issues to address",
  },
  risks: {
    element: "jpcrp_cor:BusinessRisksTextBlock",
    label_ja: "事業等のリスク",
    label_en: "Business risks",
  },
  mdna: {
    element: "jpcrp_cor:ManagementAnalysisOfFinancialPositionOperatingResultsAndCashFlowsTextBlock",
    label_ja: "経営者による財政状態、経営成績及びキャッシュ・フローの状況の分析",
    label_en: "Management analysis of financial position, operating results and cash flows",
  },
} as const;
export type TextSection = keyof typeof TEXT_SECTIONS;
export const isTextSection = (s: string | null): s is TextSection => !!s && Object.hasOwn(TEXT_SECTIONS, s);

const pdfUrl = (id: string) => `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${encodeURIComponent(id)}.pdf`;

/**
 * A text cut into paragraphs: each non-empty line, except that consecutive table rows (lines with a tab) stay one
 * paragraph (a table is translated and returned whole, row by row). Pure.
 */
export function paragraphsOf(text: string): string[] {
  const out: string[] = [];
  let table: string[] = [];
  const flush = () => {
    if (table.length) out.push(table.join("\n"));
    table = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    if (line.includes("\t")) table.push(line);
    else {
      flush();
      out.push(line);
    }
  }
  flush();
  return out;
}

/** The three items' text in one report's inline XBRL files (by element; an item tagged twice keeps both, once). Pure. */
export function textBlocksOf(files: { name: string; html: string }[]): Partial<Record<TextSection, string>> {
  const want = new Map<string, TextSection>(Object.entries(TEXT_SECTIONS).map(([k, v]) => [v.element, k as TextSection]));
  const out: Partial<Record<TextSection, string>> = {};
  for (const f of files) {
    for (const t of parseIxText(f.html, f.name)) {
      const k = want.get(t.name);
      if (!k || !t.text) continue;
      const had = out[k];
      if (!had) out[k] = t.text;
      else if (!had.includes(t.text)) out[k] = `${had}\n${t.text}`;
    }
  }
  return out;
}

export interface AnnualText {
  company: { code: string; name_en: string | null; name_ja: string | null };
  report: { doc_id: string; type: string; type_ja: string; submitted: string | null; period_end: string | null; pdf_url: string };
  /** Each item's text and the document it was read from (an amended report may carry only some items). */
  sections: Partial<Record<TextSection, { text: string; doc_id: string }>>;
}

async function readTexts(doc: EdinetDoc): Promise<Partial<Record<TextSection, { text: string; doc_id: string }>>> {
  const zip = await fetchXbrlZip(doc.doc_id);
  const { strFromU8 } = await import("fflate");
  const files = Object.keys(zip)
    .filter((n) => /PublicDoc\/.+_ixbrl\.htm$/.test(n))
    .sort()
    .map((n) => ({ name: n.split("/").pop()!, html: strFromU8(zip[n]) }));
  const blocks = textBlocksOf(files);
  return Object.fromEntries(Object.entries(blocks).map(([k, text]) => [k, { text: text!, doc_id: doc.doc_id }]));
}

/** The latest annual report's three items (a correction's where it carries them, else the original's); null: no report. */
export async function annualTextFor(code: string, opts: { names?: CodeList | null } = {}): Promise<AnnualText | null> {
  const names = opts.names ?? (await getCodeList());
  const found = await findLatestAnnualReport(code, { names });
  if (!found) return null;
  const { report, original } = found;
  const doc = report;
  let sections = await readTexts(report);
  if (report.doc_id !== original.doc_id && Object.keys(sections).length < Object.keys(TEXT_SECTIONS).length) {
    // A correction may carry only the corrected parts: the rest from the original.
    sections = { ...(await readTexts(original)), ...sections };
  }
  const entry = report.edinet_code ? names?.entries?.get(report.edinet_code) ?? null : null;
  const filled = await fillName({ code, name_en: entry?.name_en ?? null, name_ja: entry?.name ?? report.filer_name, edinet_code: report.edinet_code ?? null }, names);
  return {
    company: { code, name_en: filled.name_en ?? null, name_ja: filled.name_ja ?? null },
    report: {
      doc_id: doc.doc_id,
      type: doc.doc_type_code === "130" ? "Amended annual securities report" : "Annual securities report",
      type_ja: doc.doc_type_code === "130" ? "訂正有価証券報告書" : "有価証券報告書",
      submitted: doc.submit_datetime?.slice(0, 10) ?? null,
      period_end: original.period_end ?? doc.period_end ?? null,
      pdf_url: pdfUrl(doc.doc_id),
    },
    sections,
  };
}
