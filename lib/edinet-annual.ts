/**
 * One company's latest 有価証券報告書, read for /api/edinet/financials/{code} (docs/work-orders: 財務と指標).
 *
 * - The report: the latest 有価証券報告書 (120) found in the daily document lists, or its newest 訂正 (130) when the
 *   correction carries a CSV.
 * - Values: the type=5 CSV (UTF-16, tab-separated), as written. Nothing is converted, rounded or estimated.
 * - Which rows: the elements the EDINET taxonomy itself places under 主要な経営指標等の推移 (lib/edinet-summary-elements.json,
 *   built from the FSA's element list by scripts/taxonomy/build-summary-elements.py), plus a company's own extension
 *   elements named …SummaryOfBusinessResults / …KeyFinancialData (flagged `extension`, no English label), plus the
 *   income statement's 営業利益 (jppfs_cor:OperatingIncome / jpigp_cor:OperatingProfitLossIFRS) for 当期 and 前期.
 * - Period end dates: from the report's own XBRL contexts (type=1), never computed.
 */
import {
  fetchReportZip,
  fetchXbrlZip,
  parseLabEn,
  getDocumentsForDate,
  parseCsv,
  pickReportCsvNames,
  secCodeFor,
  type CsvRow,
  type EdinetDoc,
} from "./edinet";
import type { CodeList } from "./edinet-codelist";
import elements from "./edinet-summary-elements.json";
import { parseIxbrl, type IxFact } from "./edinet-ixbrl";

export const ANNUAL_WINDOW_DAYS = 400;

interface ElementDef {
  element_id: string;
  label_ja: string;
  label_en: string;
  item_type: string;
  period_type: string;
}
const SUMMARY = new Map<string, ElementDef>((elements.summary_of_business_results as ElementDef[]).map((e) => [e.element_id, e]));
const OPERATING = new Map<string, ElementDef>((elements.operating_income as ElementDef[]).map((e) => [e.element_id, e]));
const STANDARD_PREFIXES = new Set(["jpcrp_cor", "jppfs_cor", "jpigp_cor", "jpdei_cor"]);

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The latest 有価証券報告書 for a TSE code, newest-first through the daily lists (each list cached), stopping at the
 * first one found. A 訂正 (130) filed after it on the same report, with a CSV, is preferred.
 */
export async function findLatestAnnualReport(
  code: string,
  opts: { now?: Date; windowDays?: number; list?: (d: string) => Promise<EdinetDoc[]>; names?: CodeList | null; edinetCode?: string | null } = {},
): Promise<{ report: EdinetDoc; original: EdinetDoc } | null> {
  const sec = secCodeFor(code);
  const list = opts.list ?? getDocumentsForDate;
  const now = opts.now ?? new Date();
  const windowDays = opts.windowDays ?? ANNUAL_WINDOW_DAYS;
  const corrections: EdinetDoc[] = [];
  // EDINET answers bursts with 429: a few lists at a time (each one cached for every later call).
  const BATCH = 5;
  for (let start = 0; start < windowDays; start += BATCH) {
    const dates: string[] = [];
    for (let i = start; i < Math.min(start + BATCH, windowDays); i++) {
      const d = new Date(now);
      d.setUTCDate(now.getUTCDate() - i);
      dates.push(ymd(d));
    }
    const days = await Promise.all(dates.map((d) => list(d)));
    for (const docs of days) {
      // An investment corporation's documents carry no 証券コード: its code comes from the fund code list.
      const mine = docs.filter(
        (d) => !d.withdrawn && ((!!opts.edinetCode && d.edinet_code === opts.edinetCode) || (!!code && d.sec_code === sec) || (!!code && !d.sec_code && !!d.edinet_code && opts.names?.entries?.get(d.edinet_code)?.code === code)),
      );
      corrections.push(...mine.filter((d) => d.doc_type_code === "130"));
      const original = mine
        .filter((d) => d.doc_type_code === "120")
        .sort((a, b) => (b.submit_datetime ?? "").localeCompare(a.submit_datetime ?? ""))[0];
      if (original) {
        const fix = corrections
          .filter((c) => c.csv_flag && (c.parent_doc_id === original.doc_id || (c.submit_datetime ?? "") > (original.submit_datetime ?? "")))
          .sort((a, b) => (b.submit_datetime ?? "").localeCompare(a.submit_datetime ?? ""))[0];
        return { report: fix ?? original, original };
      }
    }
  }
  return null;
}

/** contextRef → its period end (endDate or instant), from an XBRL instance. Pure. */
export function contextEnds(xbrl: string): Map<string, string> {
  const out = new Map<string, string>();
  const rx = /<xbrli:context\s+id="([^"]+)"[\s\S]*?<\/xbrli:context>/g;
  for (const m of xbrl.matchAll(rx)) {
    const end = /<xbrli:(?:endDate|instant)>\s*([0-9-]+)\s*</.exec(m[0]);
    if (end) out.set(m[1], end[1]);
  }
  return out;
}

export type Scope = "consolidated" | "non_consolidated";
/** The base period of a context (CurrentYearDuration → CurrentYear) and its scope; null for any other axis. Pure. */
export function contextScope(contextId: string): { base: string; scope: Scope } | null {
  const m = /^((?:Current|Prior\d+)Year)(?:Duration|Instant)(?:_(.+))?$/.exec(contextId);
  if (!m) return null;
  if (!m[2]) return { base: m[1], scope: "consolidated" };
  if (m[2] === "NonConsolidatedMember") return { base: m[1], scope: "non_consolidated" };
  return null;
}

const NUMERIC = /^-?\d+(\.\d+)?$/;

export interface FinancialItem {
  element_id: string;
  label_ja: string;
  label_en: string | null;
  extension?: true;
  period: { relative: string; context_id: string; end: string | null };
  scope: Scope;
  unit: string;
  unit_id: string | null;
  value: string;
}

function item(r: CsvRow, def: ElementDef | null, ctx: { scope: Scope }, ends: Map<string, string>, labEn: Map<string, string>): FinancialItem {
  return {
    element_id: r.elementId,
    label_ja: r.itemName || def?.label_ja || "",
    // The EDINET taxonomy's English label; for a filer's own element, its own taxonomy's (_lab-en.xml), or null.
    label_en: def?.label_en ?? labEn.get(r.elementId) ?? null,
    ...(def ? {} : { extension: true as const }),
    period: { relative: r.relYear, context_id: r.contextId, end: ends.get(r.contextId) ?? null },
    scope: ctx.scope,
    unit: r.unit,
    unit_id: r.unitId || null,
    value: r.value,
  };
}

/**
 * One entry per element and scope, its periods under `values`: the element id, labels and unit are not repeated
 * for every period (a report's table is ~200 values; flat it ran to 62,000 characters). Order as in the report.
 */
export interface FinancialSeries {
  element_id: string;
  label_ja: string;
  label_en: string | null;
  extension?: true;
  scope: Scope;
  unit: string;
  unit_id: string | null;
  values: { period: string; context_id: string; period_end: string | null; value: string }[];
}

function toSeries(items: FinancialItem[]): FinancialSeries[] {
  const out = new Map<string, FinancialSeries>();
  for (const x of items) {
    const k = `${x.element_id}|${x.scope}|${x.unit_id ?? ""}`;
    if (!out.has(k)) {
      out.set(k, {
        element_id: x.element_id,
        label_ja: x.label_ja,
        label_en: x.label_en,
        ...(x.extension ? { extension: true as const } : {}),
        scope: x.scope,
        unit: x.unit,
        unit_id: x.unit_id,
        values: [],
      });
    }
    out.get(k)!.values.push({ period: x.period.relative, context_id: x.period.context_id, period_end: x.period.end, value: x.value });
  }
  for (const s of out.values()) s.values.sort((a, b) => (a.period_end ?? "").localeCompare(b.period_end ?? ""));
  return [...out.values()];
}

const group = (g: { summary: FinancialItem[]; operating: FinancialItem[] }) => ({
  summary_of_business_results: toSeries(g.summary),
  operating_income: toSeries(g.operating),
});

/** What the report says: DEI, 主要な経営指標等の推移, and 営業利益 (当期・前期). Pure. */
export function readAnnual(rows: CsvRow[], ends: Map<string, string>, labEn: Map<string, string> = new Map()) {
  const dei = (name: string) => rows.find((r) => r.elementId === `jpdei_cor:${name}`)?.value || null;
  const summary: FinancialItem[] = [];
  const operating: FinancialItem[] = [];
  const nonNumeric = new Set<string>();
  const seen = new Set<string>();
  for (const r of rows) {
    const ctx = contextScope(r.contextId);
    if (!ctx) continue;
    const key = `${r.elementId}|${r.contextId}`;
    if (seen.has(key)) continue;
    const prefix = r.elementId.split(":")[0];
    const std = SUMMARY.get(r.elementId) ?? null;
    const ext = !STANDARD_PREFIXES.has(prefix) && /(SummaryOfBusinessResults|KeyFinancialData)$/.test(r.element);
    const op = OPERATING.get(r.elementId) ?? null;
    if (!std && !ext && !op) continue;
    if (!NUMERIC.test(r.value)) {
      // Text, a dash, or a text block: not a value; listed so it can be seen it was left out.
      nonNumeric.add(r.elementId);
      continue;
    }
    seen.add(key);
    if (op) {
      if (ctx.base === "CurrentYear" || ctx.base === "Prior1Year") operating.push(item(r, op, ctx, ends, labEn));
    } else summary.push(item(r, std, ctx, ends, labEn));
  }
  return {
    ...group({ summary, operating }),
    accounting_standard: dei("AccountingStandardsDEI"),
    fiscal_year_end: dei("CurrentFiscalYearEndDateDEI"),
    whether_consolidated: dei("WhetherConsolidatedFinancialStatementsArePreparedDEI"),
    not_numeric: [...nonNumeric].sort(),
  };
}

/**
 * Fetch and read one report: its CSV (type=5) for the values and, from its XBRL ZIP (type=1), the period ends
 * (contexts), the filer's English labels (_lab-en.xml) and — with `ixbrl` — every number as placed on its pages.
 */
export async function readAnnualReport(docId: string, opts: { ixbrl?: boolean } = {}) {
  const files = await fetchReportZip(docId);
  const rows: CsvRow[] = [];
  for (const n of pickReportCsvNames(Object.keys(files))) rows.push(...parseCsv(files[n]));
  let ends = new Map<string, string>();
  let labEn = new Map<string, string>();
  let facts: IxFact[] | null = null;
  let labEnFiles: string[] = [];
  try {
    const zip = await fetchXbrlZip(docId);
    const { strFromU8 } = await import("fflate");
    const pub = Object.keys(zip).filter((n) => /PublicDoc\//.test(n));
    const inst = pub.find((n) => n.endsWith(".xbrl"));
    if (inst) ends = contextEnds(strFromU8(zip[inst]));
    labEnFiles = pub.filter((n) => n.endsWith("_lab-en.xml"));
    for (const n of labEnFiles) for (const [k, v] of parseLabEn(strFromU8(zip[n]))) labEn.set(k, v);
    if (opts.ixbrl) {
      facts = [];
      for (const n of pub.filter((x) => /_ixbrl\.htm$/.test(x))) facts.push(...parseIxbrl(strFromU8(zip[n]), n.split("/").pop()!));
    }
  } catch {
    // Without the XBRL the period ends and the filer's English labels stay null; the values are unaffected.
  }
  // Every element of the CSV once (id, 項目名), for ?verify=ixbrl: what a form the mapping does not know carries.
  const csvElements = [...new Map(rows.map((r) => [r.elementId, r.itemName])).entries()].map(([element_id, item]) => ({ element_id, item }));
  return { ...readAnnual(rows, ends, labEn), facts, lab_en_files: labEnFiles.map((n) => n.split("/").pop()!), csv_elements: csvElements };
}
