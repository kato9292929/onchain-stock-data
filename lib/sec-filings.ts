/**
 * One SEC filing's facts as EDGAR states them: the company's filing list (submissions JSON), a filing's header
 * (.hdr.sgml: acceptance time, filing date, subject company, filer, 8-K items), the documents in it (its -index.htm
 * table) and a document's text. Nothing is inferred here; parsing is of EDGAR's own fixed formats.
 */
import { SEC_CACHE, archiveDir, pad10, secJson, secText } from "./sec-fetch";
import { acceptanceFromHeader } from "./us-market";

export interface SubmissionRow {
  form: string;
  filing_date: string;
  /** Acceptance time, UTC (submissions JSON states it in UTC). */
  accepted_at: string;
  accession: string;
  primary_document: string;
  primary_doc_description: string;
  items: string[];
  file_number: string;
}

export interface Submissions {
  cik: string;
  name: string;
  tickers: string[];
  rows: SubmissionRow[];
}

interface RawSubmissions {
  name?: string;
  tickers?: string[];
  filings?: {
    recent?: Record<string, string[]>;
  };
}

/** The submissions JSON → rows, newest first (as SEC orders them). Pure. */
export function submissionRows(raw: RawSubmissions | null): SubmissionRow[] {
  const r = raw?.filings?.recent;
  if (!r?.form) return [];
  return r.form.map((form, i) => ({
    form,
    filing_date: r.filingDate?.[i] ?? "",
    accepted_at: r.acceptanceDateTime?.[i] ?? "",
    accession: r.accessionNumber?.[i] ?? "",
    primary_document: r.primaryDocument?.[i] ?? "",
    primary_doc_description: r.primaryDocDescription?.[i] ?? "",
    items: (r.items?.[i] ?? "").split(",").map((x) => x.trim()).filter(Boolean),
    file_number: r.fileNumber?.[i] ?? "",
  }));
}

export async function getSubmissions(cik: number | string): Promise<Submissions | null> {
  const raw = await secJson<RawSubmissions>(`https://data.sec.gov/submissions/CIK${pad10(cik)}.json`, SEC_CACHE.submissions);
  if (!raw) return null;
  return { cik: pad10(cik), name: raw.name ?? "", tickers: raw.tickers ?? [], rows: submissionRows(raw) };
}

// ── the filing header (.hdr.sgml) ────────────────────────────────────────────

export interface Party {
  name: string;
  cik: string;
  file_number: string | null;
}

export interface FilingHeader {
  accession: string;
  form: string;
  filing_date: string; // YYYY-MM-DD
  /** UTC, from <ACCEPTANCE-DATETIME> (stated in New York time). */
  accepted_at: string | null;
  items: string[];
  period: string | null;
  subject: Party | null;
  filed_by: Party[];
  filers: Party[];
  group_members: string[];
}

const ymd = (s: string | undefined) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : "");

function partyIn(block: string): Party {
  const name = /<CONFORMED-NAME>([^\n<]*)/.exec(block)?.[1]?.trim() ?? "";
  const cik = /<CIK>(\d+)/.exec(block)?.[1] ?? "";
  const fn = /<FILE-NUMBER>([^\n<]*)/.exec(block)?.[1]?.trim() ?? null;
  return { name, cik: cik ? pad10(cik) : "", file_number: fn || null };
}

/** EDGAR's .hdr.sgml → the header facts. Pure. */
export function parseHeader(sgml: string): FilingHeader {
  const one = (tag: string) => new RegExp(`<${tag}>([^\\n<]*)`).exec(sgml)?.[1]?.trim();
  const blocks = (tag: string) => [...sgml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]);
  const acc = one("ACCEPTANCE-DATETIME");
  return {
    accession: one("ACCESSION-NUMBER") ?? "",
    form: one("TYPE") ?? "",
    filing_date: ymd(one("FILING-DATE")),
    accepted_at: acc ? acceptanceFromHeader(acc)?.toISOString() ?? null : null,
    items: [...sgml.matchAll(/<ITEMS>([^\n<]*)/g)].map((m) => m[1].trim()).filter(Boolean),
    period: ymd(one("PERIOD")) || null,
    subject: blocks("SUBJECT-COMPANY").map(partyIn)[0] ?? null,
    filed_by: blocks("FILED-BY").map(partyIn),
    filers: blocks("FILER").map(partyIn),
    group_members: [...sgml.matchAll(/<GROUP-MEMBERS>([^\n<]*)/g)].map((m) => m[1].trim()),
  };
}

export async function getHeader(cik: number | string, accession: string): Promise<FilingHeader | null> {
  const t = await secText(`${archiveDir(cik, accession)}/${accession}.hdr.sgml`);
  return t ? parseHeader(t) : null;
}

// ── the documents in a filing (-index.htm) ───────────────────────────────────

export interface FilingDocument {
  seq: string;
  description: string;
  document: string;
  type: string;
  url: string;
}

/** The "Document Format Files" table of a filing's -index.htm. Pure. */
export function parseFilingIndex(html: string, base: string): FilingDocument[] {
  const table = /Document Format Files[\s\S]*?<table[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1] ?? "";
  const out: FilingDocument[] = [];
  for (const tr of table.split(/<tr[^>]*>/i).slice(1)) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (cells.length < 4) continue;
    const href = /href="([^"]+)"/i.exec(cells[2])?.[1] ?? "";
    const doc = href.split("/").pop()?.replace(/^.*ix\?doc=/, "") ?? "";
    if (!doc) continue;
    out.push({
      seq: htmlToText(cells[0]),
      description: htmlToText(cells[1]),
      document: doc,
      type: htmlToText(cells[3]),
      url: `${base}/${doc}`,
    });
  }
  return out;
}

export async function getFilingDocuments(cik: number | string, accession: string): Promise<FilingDocument[]> {
  const base = archiveDir(cik, accession);
  const html = await secText(`${base}/${accession}-index.htm`);
  return html ? parseFilingIndex(html, base) : [];
}

// ── text ─────────────────────────────────────────────────────────────────────

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}

/** A filing's HTML → its text on one line (tags removed, entities decoded, spaces collapsed). Pure. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[  ​]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The sentence around a match: from the previous full stop (". ") to the next, but never more than 300 characters
 * before the match (cover pages run on without full stops), trimmed to `max` characters. Pure.
 */
export function sentenceAt(text: string, index: number, max = 600): string {
  const prev = text.lastIndexOf(". ", index);
  let a = prev < 0 ? 0 : prev + 2;
  if (index - a > 300) {
    a = index - 300;
    const sp = text.indexOf(" ", a);
    if (sp >= 0 && sp < index) a = sp + 1;
  }
  let b = text.indexOf(". ", index);
  b = b < 0 ? text.length : b + 1;
  const s = text.slice(a, b).trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** The SEC's names of the 8-K items (Form 8-K General Instructions). */
export const EIGHT_K_ITEMS: Record<string, string> = {
  "1.01": "Entry into a Material Definitive Agreement",
  "1.02": "Termination of a Material Definitive Agreement",
  "1.03": "Bankruptcy or Receivership",
  "1.04": "Mine Safety - Reporting of Shutdowns and Patterns of Violations",
  "1.05": "Material Cybersecurity Incidents",
  "2.01": "Completion of Acquisition or Disposition of Assets",
  "2.02": "Results of Operations and Financial Condition",
  "2.03": "Creation of a Direct Financial Obligation or an Obligation under an Off-Balance Sheet Arrangement of a Registrant",
  "2.04": "Triggering Events That Accelerate or Increase a Direct Financial Obligation or an Obligation under an Off-Balance Sheet Arrangement",
  "2.05": "Costs Associated with Exit or Disposal Activities",
  "2.06": "Material Impairments",
  "3.01": "Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing",
  "3.02": "Unregistered Sales of Equity Securities",
  "3.03": "Material Modification to Rights of Security Holders",
  "4.01": "Changes in Registrant's Certifying Accountant",
  "4.02": "Non-Reliance on Previously Issued Financial Statements or a Related Audit Report or Completed Interim Review",
  "5.01": "Changes in Control of Registrant",
  "5.02": "Departure of Directors or Certain Officers; Election of Directors; Appointment of Certain Officers; Compensatory Arrangements of Certain Officers",
  "5.03": "Amendments to Articles of Incorporation or Bylaws; Change in Fiscal Year",
  "5.04": "Temporary Suspension of Trading Under Registrant's Employee Benefit Plans",
  "5.05": "Amendment to Registrant's Code of Ethics, or Waiver of a Provision of the Code of Ethics",
  "5.06": "Change in Shell Company Status",
  "5.07": "Submission of Matters to a Vote of Security Holders",
  "5.08": "Shareholder Director Nominations",
  "6.01": "ABS Informational and Computational Material",
  "6.02": "Change of Servicer or Trustee",
  "6.03": "Change in Credit Enhancement or Other External Support",
  "6.04": "Failure to Make a Required Distribution",
  "6.05": "Securities Act Updating Disclosure",
  "6.06": "Static Pool",
  "7.01": "Regulation FD Disclosure",
  "8.01": "Other Events",
  "9.01": "Financial Statements and Exhibits",
};

export const itemsOut = (items: string[]) => items.map((n) => ({ item: n, name: EIGHT_K_ITEMS[n] ?? null }));
