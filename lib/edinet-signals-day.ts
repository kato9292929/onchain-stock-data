/**
 * One EDINET day of large-holding reports, classified by lib/edinet-signals.ts. Reads the day's document list and the
 * XBRL of every 350 / 360 not already left out by its description (each fetch cached weekly, bounded concurrency).
 */
import {
  LARGE_HOLDING_DOC_TYPES,
  fetchXbrlInstance,
  getDocumentsForDate,
  largeHoldingKind,
  parseLargeHoldingCover,
  parseLargeHoldingXbrl,
  type EdinetDoc,
  type LargeHoldingDetail,
  type LargeHoldingKind,
} from "./edinet";
import { nameEn, type CodeList } from "./edinet-codelist";
import { excludeReason, signalReasons, specialBasis, type ExcludeReason, type SignalReason, type SpecialBasis } from "./edinet-signals";

export interface DayFiling {
  doc_id: string;
  kind: LargeHoldingKind;
  doc_type_code: string;
  doc_description: string | null;
  holder_name: string | null;
  holder_edinet_code: string | null;
  issuer_edinet_code: string | null;
  submit_datetime: string | null;
  clause: string | null;
  /** On a correction: the report it corrects and that report's 根拠条文 (null when not set or not readable). */
  parent_doc_id: string | null;
  original_clause: string | null;
  special_basis: SpecialBasis | null;
  holding: LargeHoldingDetail | null;
  /** Set when the XBRL could not be read. */
  read_error?: string;
  excluded: ExcludeReason | null;
  reasons: SignalReason[];
}

export interface SignalDay {
  date: string;
  total: number;
  excluded: number;
  unreadable: number;
  filings: DayFiling[];
}

const XBRL_CONCURRENCY = 6;

/** Classify one day's reports. `docs` and `readXbrl` are injectable for tests. */
export async function classifyDay(
  date: string,
  docs: EdinetDoc[],
  readXbrl: (docId: string) => Promise<string> = fetchXbrlInstance,
): Promise<SignalDay> {
  const seen = new Set<string>();
  const reports = docs.filter((d) => {
    if (d.withdrawn || !d.doc_id || seen.has(d.doc_id)) return false;
    if (!d.doc_type_code || !LARGE_HOLDING_DOC_TYPES.includes(d.doc_type_code)) return false;
    seen.add(d.doc_id);
    return true;
  });
  const filings: DayFiling[] = reports.map((d) => ({
    doc_id: d.doc_id,
    kind: largeHoldingKind(d.doc_type_code, d.doc_description),
    doc_type_code: d.doc_type_code!,
    doc_description: d.doc_description,
    holder_name: d.filer_name,
    holder_edinet_code: d.edinet_code,
    issuer_edinet_code: d.issuer_edinet_code ?? null,
    submit_datetime: d.submit_datetime,
    clause: null,
    parent_doc_id: d.parent_doc_id ?? null,
    original_clause: null,
    special_basis: null,
    holding: null,
    excluded: null,
    reasons: [],
  }));
  // A special-regime report is known from its description: its XBRL is not read.
  for (const f of filings) f.excluded = excludeReason(f);
  const toRead = filings.filter((f) => !f.excluded);
  for (let i = 0; i < toRead.length; i += XBRL_CONCURRENCY) {
    await Promise.all(
      toRead.slice(i, i + XBRL_CONCURRENCY).map(async (f) => {
        try {
          const xml = await readXbrl(f.doc_id);
          f.holding = parseLargeHoldingXbrl(xml);
          f.clause = parseLargeHoldingCover(xml).clause;
        } catch (e) {
          f.read_error = e instanceof Error ? e.message : String(e);
        }
        // A correction is judged by the report it corrects. Its failure to read leaves the correction's own clause.
        if (f.kind === "correction" && f.parent_doc_id) {
          try {
            f.original_clause = parseLargeHoldingCover(await readXbrl(f.parent_doc_id)).clause;
          } catch {
            f.original_clause = null;
          }
        }
      }),
    );
  }
  for (const f of filings) f.special_basis = specialBasis(f);
  for (const f of toRead) {
    f.excluded = excludeReason(f);
    // An unreadable report is never a signal (nothing is inferred); it is counted apart.
    f.reasons = f.excluded || f.read_error ? [] : signalReasons(f);
  }
  return {
    date,
    total: filings.length,
    excluded: filings.filter((f) => f.excluded).length,
    unreadable: filings.filter((f) => f.read_error).length,
    filings,
  };
}

/** The most recent JST date up to `from` with any EDINET documents (looks back at most 10 days). */
export async function latestBusinessDay(from: Date = new Date(), list = getDocumentsForDate): Promise<string | null> {
  const jst = new Date(from.getTime() + 9 * 3600_000);
  for (let i = 0; i < 10; i++) {
    const d = new Date(jst);
    d.setUTCDate(jst.getUTCDate() - i);
    const ymd = d.toISOString().slice(0, 10);
    if ((await list(ymd)).length) return ymd;
  }
  return null;
}

/** The English name of 提出者 1 (the first filer in the report), or null. */
export function firstFilerEn(names: CodeList | null, h: LargeHoldingDetail | null): string | null {
  const f = h?.holders.find((x) => x.role === "filer") ?? h?.holders[0];
  return f ? nameEn(names, f.name) : null;
}

/** A filing as sold: the fields a trader needs, with the original text in full. */
export function signalOut(f: DayFiling, names: CodeList | null = null) {
  const h = f.holding!;
  const code = h.issuer_code ? h.issuer_code.replace(/^(\d{3}[0-9A-Z])0$/, "$1") : null;
  return {
    code,
    company_name: h.issuer_name,
    company_name_en: nameEn(names, h.issuer_name, f.issuer_edinet_code),
    holder_name: f.holder_name,
    // The filer's own English name; else that of 提出者 1 as the report itself spells it (e.g. Dalton Investments).
    holder_name_en: nameEn(names, f.holder_name, f.holder_edinet_code) ?? firstFilerEn(names, h),
    submit_datetime: f.submit_datetime,
    filing_requirement_date: h.filing_requirement_date,
    doc_id: f.doc_id,
    pdf_api_url: `https://api.edinet-fsa.go.jp/api/v2/documents/${encodeURIComponent(f.doc_id)}?type=2`,
    kind: f.kind,
    parent_doc_id: f.parent_doc_id,
    reasons: f.reasons,
    ratio_pct: h.ratio_pct,
    ratio_last_report_pct: h.ratio_last_report_pct,
    change_pt: h.change_pt,
    shares_held: h.shares_held,
    holders: h.holders.map((x) => ({ name: x.name, name_en: nameEn(names, x.name), role: x.role ?? null, ratio_pct: x.ratio_pct, shares_held: x.shares_held, purpose: x.purpose, important_proposal: x.important_proposal })),
    token_mint: null as string | null,
  };
}
