/**
 * EDINET (金融庁) API v2 client — live disclosure metadata for JP companies.
 *
 * Terms compliance (baked into every response that uses this):
 *  - 出典明記: SOURCE_LABEL (PDL1.0 の記載例どおり) and EDITED_LABEL are attached to every payload.
 *  - 加工の明示: PROCESSED_BY states that we filter/reshape the API's
 *    documents.json (type=2) — the original filings themselves are unchanged.
 *  - API経由・週次・キャッシュ: fetched only through the official v2 API, and each
 *    date's document list is cached for a week (Next fetch revalidate), so a
 *    weekly sweep re-reads the same cached lists instead of hammering EDINET.
 *
 * The API key is passed as the `Subscription-Key` query parameter (EDINET v2).
 * It is read from EDINET_API_KEY (a deploy secret) and never logged or returned.
 */
import { specialBasis } from "./edinet-signals";

const BASE = "https://api.edinet-fsa.go.jp/api/v2";

/** 規約: 出典表示。Attach verbatim to every response built from EDINET data. */
/** 出典 (EDINET 利用規約 PDL1.0 1.1 ア, its 記載例). */
export const EDINET_SITE_URL = "https://disclosure2.edinet-fsa.go.jp/";
export const PDL_URL = "https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/WZEK0030.html";
export const SOURCE_LABEL = `出典：EDINET閲覧（提出）サイト（${EDINET_SITE_URL}）、PDL1.0（${PDL_URL}）`;
/** 編集・加工の明示 (PDL1.0 1.1 イ, its 記載例): what was edited and by whom, apart from 出典. */
export const EDITED_LABEL = `EDINET閲覧（提出）サイト（${EDINET_SITE_URL}）をもとに onchain-stock-data（osd.x402jp.com）作成`;

/** 規約: 加工の明示。We locate the company's latest annual/quarterly/half-year
 * report by securities code and extract the standard XBRL financial elements
 * (sales / operating income / net income) from the official type=5 CSV; the
 * original filings themselves are not altered. */
export const PROCESSED_BY =
  "onchain-stock-data — EDINET API v2 の書類一覧から、当該証券コードの会社を発行者とする" +
  "大量保有報告書・変更報告書（350）と訂正報告書（360）を特定し、新しい順に一覧化。新しい 5 件は" +
  "各報告書の XBRL（EDINET 大量保有タクソノミ）から株券等保有割合・直前の保有割合・" +
  "保有株数・発行済株式数・保有目的・重要提案行為などを読み取り、割合は % に換算して供給" +
  "（原本の開示書類は改変していない。書類に無い値は null で、推計しない）。";

/**
 * Financial-figure extraction is DISABLED.
 *
 * The candidate-element + first-match extractor is structurally too fragile for
 * EDINET's heterogeneity: IFRS filers use company-extension elements (e.g.
 * Toyota's OperatingRevenuesIFRSKeyFinancialData) that aren't in a fixed
 * candidate list, the same standard element repeats across contexts
 * (連結/個別/前期/セグメント), and there is no canonical sales/OP/NI element across
 * JGAAP/IFRS/US-GAAP/銀行/保険. It shipped wrong values live (Sony sales ¥1,644億
 * and a net loss; Toyota mixing 単体 sales with 連結 net income). Rather than serve
 * fabricated-looking figures, the paid endpoint returns disclosure metadata +
 * accounting period only. The parser/extractor code is retained (dormant) for a
 * future taxonomy-mapped rewrite; flip this to true only after per-taxonomy maps
 * + strict context selection are validated against known actuals for real filers.
 */
export const FINANCIALS_ENABLED = false;

/** Honest status attached to every payload while extraction is disabled. */
export const FINANCIALS_PAUSED_NOTE =
  "財務数値（売上高・営業利益・純利益）は現在提供していません。抽出の信頼性を" +
  "確保できていないため一時停止中で、書類メタデータと会計期間のみ供給します。";

/** Weekly cache (seconds) for each date's document list and each doc's financials. */
const WEEK_SECONDS = 7 * 24 * 60 * 60;

/** Default lookback window (calendar days) for the metadata-only endpoint. */
export const DEFAULT_WINDOW_DAYS = 14;

/**
 * Window (calendar days) scanned to find a company's latest financial report.
 * Post-2024 most filers lodge an 有報 (annual) + 半期 (semi-annual) on EDINET,
 * so ~120 days reliably catches the most recent one for the common March
 * fiscal-year filers; companies with nothing in the window return
 * financials_available:false rather than a fabricated figure.
 */
export const FINANCIAL_WINDOW_DAYS = 120;

/**
 * EDINET doc_type codes that carry audited/reviewed financial statements:
 *   120 = 有価証券報告書 (annual), 140 = 四半期報告書 (quarterly, pre-2024),
 *   160 = 半期報告書 (semi-annual). 決算短信 is NOT here — it is filed on TDnet,
 *   not EDINET, so it is out of scope by design.
 */
export const REPORT_DOC_TYPES = ["120", "140", "160"];

export interface EdinetDoc {
  doc_id: string;
  edinet_code: string | null;
  /** 発行者 EDINET コード: on a 大量保有報告書, the company whose shares are held. */
  issuer_edinet_code?: string | null;
  /** EDINET withdrawalStatus "1" = 取下げ (withdrawn). */
  withdrawn?: boolean;
  sec_code: string | null;
  filer_name: string | null;
  doc_description: string | null;
  doc_type_code: string | null;
  submit_datetime: string | null;
  period_start: string | null;
  period_end: string | null;
  /** 親書類管理番号: on a 訂正報告書, the report it corrects (set only when the filer set it, EDINET API spec 3-1). */
  parent_doc_id?: string | null;
  /** 対象 EDINET コード: on a 公開買付 document, the company whose shares are bought. */
  subject_edinet_code?: string | null;
  /** 府令コード: 010 企業内容等の開示, 030 特定有価証券 (investment trusts and other funds), … (API spec v2, 4-1). */
  ordinance_code?: string | null;
  /** EDINET flags: a CSV (type=5) / XBRL (type=1) / PDF (type=2) exists for this document. */
  csv_flag?: boolean;
  xbrl_flag?: boolean;
  pdf_flag?: boolean;
}

/** Raw EDINET v2 documents.json result row (subset we use). */
interface RawResult {
  docID?: string;
  edinetCode?: string | null;
  issuerEdinetCode?: string | null;
  withdrawalStatus?: string | null;
  secCode?: string | null;
  filerName?: string | null;
  docDescription?: string | null;
  docTypeCode?: string | null;
  submitDateTime?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  parentDocID?: string | null;
  subjectEdinetCode?: string | null;
  ordinanceCode?: string | null;
  csvFlag?: string | null;
  xbrlFlag?: string | null;
  pdfFlag?: string | null;
}

function apiKey(): string {
  const k = process.env.EDINET_API_KEY;
  if (!k) throw new Error("EDINET_API_KEY not set");
  return k;
}

/** A 4-digit TSE ticker maps to the EDINET 5-digit securities code by a
 * trailing "0" (e.g. 7203 → 72030). Pass-through for values already 5-digit. */
export function secCodeFor(ticker: string): string {
  const t = String(ticker).trim();
  // EDINET's 証券コード is the TSE code plus a check digit 0, also for the alphanumeric codes of 2024 on (215A → 215A0).
  if (/^\d{3}[0-9A-Z]$/.test(t)) return `${t}0`;
  return t;
}

export function reshape(r: RawResult): EdinetDoc {
  return {
    doc_id: r.docID ?? "",
    edinet_code: r.edinetCode ?? null,
    issuer_edinet_code: r.issuerEdinetCode ?? null,
    withdrawn: r.withdrawalStatus === "1",
    sec_code: r.secCode ?? null,
    filer_name: r.filerName ?? null,
    doc_description: r.docDescription ?? null,
    doc_type_code: r.docTypeCode ?? null,
    submit_datetime: r.submitDateTime ?? null,
    period_start: r.periodStart ?? null,
    period_end: r.periodEnd ?? null,
    parent_doc_id: r.parentDocID ?? null,
    subject_edinet_code: r.subjectEdinetCode ?? null,
    ordinance_code: r.ordinanceCode ?? null,
    csv_flag: r.csvFlag === "1",
    xbrl_flag: r.xbrlFlag === "1",
    pdf_flag: r.pdfFlag === "1",
  };
}

/**
 * EDINET answers an error (429 Too Many Requests, 500 …) with HTTP 200 and a JSON body whose metadata.status says so
 * (API spec v2, 3-3), and the document API with a JSON body instead of the ZIP. Such a 200 must never be read as data
 * or cached: it once made whole days look empty for a week. Errors throw, and a throw is never cached.
 *
 * The API key travels in the URL (`Subscription-Key`, EDINET API v2), so the URL is never handed to Next's fetch
 * cache: its key is the URL, and Next logs that URL whenever an entry is over 2MB ("Failed to set Next.js data cache
 * for https://api.edinet-fsa.go.jp/…&Subscription-Key=…", seen in production 2026-12-08). EDINET is fetched with
 * `cache: "no-store"`, and the result is cached by OSD under the tag alone (`edinet-list-<date>`, `edinet-doc5-<id>`),
 * which holds no key. Any message carrying the URL goes through redactEdinetUrl.
 */
export type EdinetBody = { kind: "json"; json: { metadata?: { status?: string; message?: string }; results?: RawResult[] } } | { kind: "zip"; bytes: Uint8Array };
type CachedBody = null | { kind: "json"; json: Extract<EdinetBody, { kind: "json" }>["json"] } | { kind: "zip"; b64: string };

export function redactEdinetUrl(text: string): string {
  return text.replace(/(Subscription-Key=)[^&\s"']+/gi, "$1***");
}

export const EDINET_FETCH_TIMEOUT_MS = 12_000;

async function fetchEdinetNoStore(url: string, want: "json" | "zip", attempts: number): Promise<EdinetBody | null> {
  let last = "";
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500 * i));
    try {
      // A stuck connection must not hold a caller (an MCP tool, a paid route) past its own deadline.
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(EDINET_FETCH_TIMEOUT_MS) });
      if (res.status === 400 || res.status === 404) return null; // nothing EDINET keeps under this date / id
      if (!res.ok) {
        last = `HTTP ${res.status}`;
        continue;
      }
      const type = res.headers.get("content-type") ?? "";
      if (want === "zip" && !/json/i.test(type)) return { kind: "zip", bytes: new Uint8Array(await res.arrayBuffer()) };
      const json = (await res.json()) as { metadata?: { status?: string; message?: string }; results?: RawResult[]; StatusCode?: number };
      const status = json.metadata?.status ?? (json.StatusCode != null ? String(json.StatusCode) : "200");
      if (want === "json" && status === "200") return { kind: "json", json };
      if (status === "404" || status === "400") return null;
      last = `EDINET ${status} ${json.metadata?.message ?? ""}`.trim();
    } catch (e) {
      last = redactEdinetUrl(e instanceof Error ? e.message : String(e));
    }
  }
  throw new Error(`EDINET unavailable for ${redactEdinetUrl(url)} (${last})`);
}

function toCached(body: EdinetBody | null): CachedBody {
  if (!body) return null;
  return body.kind === "zip" ? { kind: "zip", b64: Buffer.from(body.bytes).toString("base64") } : body;
}
function fromCached(c: CachedBody): EdinetBody | null {
  if (!c) return null;
  return c.kind === "zip" ? { kind: "zip", bytes: new Uint8Array(Buffer.from(c.b64, "base64")) } : c;
}

export async function edinetFetch(url: string, opts: { revalidate: number; tag: string; want: "json" | "zip"; attempts?: number }): Promise<EdinetBody | null> {
  const run = async () => toCached(await fetchEdinetNoStore(url, opts.want, opts.attempts ?? 3));
  let cached: CachedBody;
  try {
    const { unstable_cache } = await import("next/cache");
    // Keyed by the tag (date / doc id and type) only: the URL, and so the API key, is not part of the cache key.
    cached = await unstable_cache(run, ["edinet", opts.tag], { revalidate: opts.revalidate, tags: [opts.tag] })();
  } catch (e) {
    // Outside a Next request (tests, scripts) there is no cache: fetch directly. EDINET's own failures rethrow.
    if (!(e instanceof Error && /incrementalCache missing/.test(e.message))) throw e;
    cached = await run();
  }
  return fromCached(cached);
}

/** A list still being filed into (the last RECENT_LIST_DAYS JST days) is refetched every 10 minutes; older ones weekly. */
const RECENT_LIST_DAYS = 3;
export const RECENT_LIST_SECONDS = 600;
export function listRevalidateSeconds(date: string, now: Date = new Date()): number {
  const jstToday = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const age = (Date.parse(jstToday) - Date.parse(date)) / 86_400_000;
  return Number.isFinite(age) && age < RECENT_LIST_DAYS ? RECENT_LIST_SECONDS : WEEK_SECONDS;
}

/** Fetch one date's document list (type=2 metadata) via the v2 API. Cached for
 * a week so a weekly sweep never re-hits EDINET for the same date. Returns []
 * for holidays / empty days; throws when the list cannot be fetched (after retries). */
export async function getDocumentsForDate(date: string, now: Date = new Date()): Promise<EdinetDoc[]> {
  const url = `${BASE}/documents.json?date=${encodeURIComponent(date)}&type=2&Subscription-Key=${encodeURIComponent(apiKey())}`;
  // A failed fetch (or EDINET's 200 with an error status) is never an empty day: see edinetFetch.
  const body = await edinetFetch(url, { revalidate: listRevalidateSeconds(date, now), tag: `edinet-list-${date}`, want: "json" });
  if (!body || body.kind !== "json") return [];
  return (body.json.results ?? []).map(reshape);
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Recent filings for one company (by securities code), scanning a cached window
 * of daily lists. Sorted newest-first. Each date list is cached weekly and
 * shared across every ticker in a sweep, so cost to EDINET is bounded by the
 * window size, not by the number of companies queried.
 */
export async function getRecentDocumentsForCompany(
  ticker: string,
  windowDays: number = DEFAULT_WINDOW_DAYS,
): Promise<{ sec_code: string; documents: EdinetDoc[] }> {
  const sec = secCodeFor(ticker);
  const dates: string[] = [];
  const today = new Date();
  for (let i = 0; i < windowDays; i++) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() - i);
    dates.push(ymd(d));
  }
  const lists = await Promise.all(dates.map((d) => getDocumentsForDate(d)));
  const docs = lists
    .flat()
    .filter((doc) => doc.sec_code && doc.sec_code === sec)
    .sort((a, b) => (a.submit_datetime ?? "").localeCompare(b.submit_datetime ?? ""))
    .reverse();
  return { sec_code: sec, documents: docs };
}

// ── Financials extraction ───────────────────────────────────────────────────

export interface EdinetFinancials {
  sec_code: string;
  financials_available: boolean;
  filer_name: string | null;
  doc_id: string | null;
  doc_type_code: string | null;
  doc_description: string | null;
  submit_datetime: string | null;
  period: { start: string | null; end: string | null };
  unit: "JPY";
  sales: number | null;
  operating_income: number | null;
  net_income: number | null;
  /** Present while FINANCIALS_ENABLED is false: an honest note that figures are
   * intentionally not served (metadata + period only). */
  financials_note?: string;
  /** Diagnostic (only when financials_available is false): the biggest current
   * 連結 JPY rows, so the real revenue/income element IDs are visible in the
   * normal response — no debug query needed. */
  debug_unmatched?: UnmatchedRow[];
}

/** Fetch a chunk of dates' lists with bounded concurrency (gentle on EDINET). */
async function fetchDateLists(dates: string[], concurrency = 8): Promise<EdinetDoc[]> {
  const out: EdinetDoc[] = [];
  for (let i = 0; i < dates.length; i += concurrency) {
    const batch = dates.slice(i, i + concurrency);
    const lists = await Promise.all(batch.map((d) => getDocumentsForDate(d)));
    for (const l of lists) out.push(...l);
  }
  return out;
}

/**
 * The company's single latest financial report (有報/四半期/半期) within the
 * scan window, or null if none is filed there. Each date list is weekly-cached
 * and shared, so a sweep pays the window cost once, not per company.
 */
export async function getLatestReport(
  ticker: string,
  windowDays: number = FINANCIAL_WINDOW_DAYS,
): Promise<EdinetDoc | null> {
  const sec = secCodeFor(ticker);
  const today = new Date();
  const dates: string[] = [];
  for (let i = 0; i < windowDays; i++) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() - i);
    dates.push(ymd(d));
  }
  const all = await fetchDateLists(dates);
  const reports = all.filter(
    (doc) =>
      doc.sec_code === sec &&
      doc.doc_type_code != null &&
      REPORT_DOC_TYPES.includes(doc.doc_type_code),
  );
  if (reports.length === 0) return null;
  reports.sort((a, b) => (b.submit_datetime ?? "").localeCompare(a.submit_datetime ?? ""));
  return reports[0];
}

/** Candidate XBRL element local-names (after the ":") per metric, priority order.
 * Namespace-agnostic (jppfs_cor / jpigp_cor / jpcrp_cor …) — we match the local
 * name so JGAAP, IFRS and the "主要な経営指標等" summary are all covered. */
/**
 * Standard XBRL element local-names (after the ":") per metric, priority order.
 * The "主要な経営指標等 (SummaryOfBusinessResults)" elements are standardized by
 * accounting standard (JGAAP / IFRS / USGAAP), so they are the primary source;
 * the primary-statement elements are alternates. Matched by local name because
 * the namespace prefix drifts across taxonomy versions.
 *
 * NOTE: 経常利益 (OrdinaryIncome…) is deliberately NOT an operating-income
 * alternate — it is a different line, so substituting it would be fabrication.
 */
const ELEMENTS: Record<"sales" | "operating_income" | "net_income", string[]> = {
  sales: [
    "NetSalesSummaryOfBusinessResults", // JGAAP 売上高
    "RevenueIFRSSummaryOfBusinessResults", // IFRS 売上収益
    "OperatingRevenuesIFRSKeyFinancialData", // IFRS 営業収益 (finance-arm filers: Toyota/Sony)
    "RevenuesUSGAAPSummaryOfBusinessResults", // USGAAP
    "NetSales", // JGAAP primary-statement alternate (jppfs_cor)
    "RevenueIFRS", // IFRS primary-statement alternate (jpigp_cor)
  ],
  operating_income: [
    "OperatingProfitLossIFRSSummaryOfBusinessResults", // IFRS
    "OperatingIncomeLossUSGAAPSummaryOfBusinessResults", // USGAAP
    "OperatingIncome", // JGAAP primary-statement (jppfs_cor)
    "OperatingProfitLossIFRS", // IFRS primary-statement alternate (jpigp_cor)
    // JGAAP summary rarely carries 営業利益 → stays null (do NOT use 経常利益)
  ],
  net_income: [
    "ProfitLossAttributableToOwnersOfParentSummaryOfBusinessResults", // JGAAP
    "ProfitLossAttributableToOwnersOfParentIFRSSummaryOfBusinessResults", // IFRS
    "NetIncomeLossAttributableToOwnersOfParentUSGAAPSummaryOfBusinessResults", // USGAAP
    "ProfitLossAttributableToOwnersOfParent", // JGAAP primary-statement alternate
    "ProfitLossAttributableToOwnersOfParentIFRS", // IFRS primary-statement alternate
  ],
};

export interface CsvRow {
  elementId: string; // full 要素ID (with namespace prefix)
  element: string; // local name after ":"
  itemName: string; // 項目名
  contextId: string; // コンテキストID
  relYear: string; // 相対年度
  consolidated: string; // 連結・個別
  periodType: string; // 期間・時点
  unit: string; // 単位
  unitId?: string; // ユニットID
  value: string; // 値
}

/** Decode an EDINET type=5 CSV file: UTF-16LE with a leading BOM. */
function decodeCsv(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("utf16le").replace(/^﻿/, "");
}

/**
 * RFC 4180-style parser, TAB delimiter. EDINET quotes the 「値」column (and
 * sometimes 項目名) with double-quotes, and a quoted field may contain RAW tabs
 * and RAW newlines — so a naive split('\t') / line-split shreds the table
 * ("columns not found"). This tracks quote state char-by-char instead.
 */
function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  let fieldStart = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
    } else if (ch === "\t") {
      row.push(field);
      field = "";
      fieldStart = true;
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      field = "";
      row = [];
      fieldStart = true;
    } else if (ch === "\r") {
      // CRLF — ignore the CR
    } else {
      field += ch;
      fieldStart = false;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Parse a decoded EDINET CSV into typed rows. Throws on a genuine structural
 * mismatch (9-column header 要素ID…値 not found) — fail loud on the paid path;
 * the debug endpoint catches it and returns diagnostics instead. Exported for
 * unit tests (synthetic UTF-16LE bytes → rows). */
export function parseCsv(bytes: Uint8Array): CsvRow[] {
  const table = parseTsv(decodeCsv(bytes));
  if (table.length < 2) throw new Error("EDINET CSV: no data rows");
  const header = table[0].map((h) => h.trim());
  const idx = (name: string) => header.indexOf(name);
  const iEl = idx("要素ID");
  const iName = idx("項目名");
  const iCtx = idx("コンテキストID");
  const iRel = idx("相対年度");
  const iCon = idx("連結・個別");
  const iPer = idx("期間・時点");
  const iUnit = idx("単位");
  const iUnitId = idx("ユニットID");
  const iVal = idx("値");
  if (iEl < 0 || iVal < 0) {
    throw new Error(
      `EDINET CSV: header mismatch (要素ID/値 not found; cols=${header.length})`,
    );
  }
  const rows: CsvRow[] = [];
  for (let i = 1; i < table.length; i++) {
    const c = table[i];
    if (c.length <= iEl) continue;
    const elementId = (c[iEl] ?? "").trim();
    const element = elementId.split(":").pop() ?? "";
    if (!element) continue;
    rows.push({
      elementId,
      element,
      itemName: iName >= 0 ? (c[iName] ?? "").trim() : "",
      contextId: iCtx >= 0 ? (c[iCtx] ?? "").trim() : "",
      relYear: iRel >= 0 ? (c[iRel] ?? "").trim() : "",
      consolidated: iCon >= 0 ? (c[iCon] ?? "").trim() : "",
      periodType: iPer >= 0 ? (c[iPer] ?? "").trim() : "",
      unit: iUnit >= 0 ? (c[iUnit] ?? "").trim() : "",
      unitId: iUnitId >= 0 ? (c[iUnitId] ?? "").trim() : "",
      value: (c[iVal] ?? "").trim(),
    });
  }
  return rows;
}

/** True if the row is the current-period, JPY, monetary value we want. */
function isCurrentJpy(r: CsvRow): boolean {
  const jpy = r.unit.includes("円") || r.unit.toUpperCase().includes("JPY");
  const current = r.relYear === "当期" || r.relYear === "";
  return jpy && current && r.value !== "" && !Number.isNaN(Number(r.value));
}

/**
 * True if the row's value is the CONSOLIDATED (連結) group figure.
 *
 * The 「連結・個別」CSV column is useless — EDINET fills it with "その他" for the
 * 主要な経営指標等 rows regardless of which table they belong to. The real
 * distinction lives in the CONTEXT ID: the consolidated group total sits on the
 * base period context (e.g. `CurrentYearDuration`), while the parent-only (単体)
 * figure is tagged `..._NonConsolidatedMember` and any segment / other breakdown
 * carries some other `..._…Member` axis. So: reject NonConsolidated, and reject
 * every dimensional Member context — what's left is the consolidated total.
 *
 * A 単体-only filer (no subsidiaries) has no NonConsolidatedMember rows at all;
 * its figures live on the base context too, so they still pass here.
 */
function isConsolidatedContext(ctx: string): boolean {
  if (/NonConsolidated/i.test(ctx)) return false;
  if (/Member/.test(ctx)) return false; // any dimensional member = a breakdown, not the group total
  return true;
}

/**
 * Pick a metric's value from parsed rows: current + JPY, trying each candidate
 * element in priority order. Prefers the CONSOLIDATED-context row (see
 * isConsolidatedContext); only if no candidate has a consolidated row does it
 * fall back to any context (covers 単体-only filers). Returns null if none match.
 */
function pickMetric(rows: CsvRow[], candidates: string[]): number | null {
  for (const name of candidates) {
    const hit = rows.find(
      (r) => r.element === name && isCurrentJpy(r) && isConsolidatedContext(r.contextId),
    );
    if (hit) return Number(hit.value);
  }
  for (const name of candidates) {
    const hit = rows.find((r) => r.element === name && isCurrentJpy(r));
    if (hit) return Number(hit.value);
  }
  return null;
}

/** Pure extraction of the three headline figures from parsed rows (consolidated
 * preferred via context). Exported so it can be unit-tested against synthetic
 * rows without touching the network. */
export function extractFromRows(rows: CsvRow[]): {
  sales: number | null;
  operating_income: number | null;
  net_income: number | null;
} {
  return {
    sales: pickMetric(rows, ELEMENTS.sales),
    operating_income: pickMetric(rows, ELEMENTS.operating_income),
    net_income: pickMetric(rows, ELEMENTS.net_income),
  };
}

/** Choose the report-body CSV(s) from a type=5 bundle: the 有報 body is the
 * `jpcrp…` file; audit reports (`jpaud…`) and manifests are excluded. */
export function pickReportCsvNames(names: string[]): string[] {
  const base = (n: string) => (n.split("/").pop() ?? n).toLowerCase();
  const csvs = names.filter((n) => base(n).endsWith(".csv"));
  const jpcrp = csvs.filter((n) => base(n).startsWith("jpcrp"));
  if (jpcrp.length) return jpcrp;
  return csvs.filter((n) => !base(n).startsWith("jpaud")); // fallback: non-audit
}

/** Fetch + unzip a doc's type=5 bundle. Throws on fetch error / non-ZIP. */
export async function fetchReportZip(docId: string): Promise<Record<string, Uint8Array>> {
  const url = `${BASE}/documents/${encodeURIComponent(docId)}?type=5&Subscription-Key=${encodeURIComponent(apiKey())}`;
  const body = await edinetFetch(url, { revalidate: WEEK_SECONDS, tag: `edinet-doc5-${docId}`, want: "zip" });
  if (!body || body.kind !== "zip") throw new Error(`EDINET type=5: no CSV for ${docId}`);
  const buf = body.bytes;
  const { unzipSync } = await import("fflate");
  return unzipSync(buf); // throws if not a valid ZIP
}

/** Parsed rows of a report's main CSV(s). FAIL LOUD on a structural failure. */
async function fetchReportRows(docId: string): Promise<CsvRow[]> {
  const files = await fetchReportZip(docId);
  const names = pickReportCsvNames(Object.keys(files));
  const rows: CsvRow[] = [];
  for (const n of names) rows.push(...parseCsv(files[n]));
  if (rows.length === 0) {
    throw new Error(`EDINET type=5 bundle has no parseable rows for ${docId} (csvs=${names.length})`);
  }
  return rows;
}

export interface UnmatchedRow {
  element_id: string;
  item_name: string;
  context: string;
  consolidated: boolean;
  value: string;
}

/** The largest current-period JPY monetary rows, deduped by element, consolidated
 * first. Attached to the response when extraction fails so the real revenue/income
 * element IDs are visible (sales/opinc/net income are among the biggest figures)
 * without needing the debug query. Diagnostic only, never used as a value. */
function topMonetaryRows(rows: CsvRow[], limit: number): UnmatchedRow[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => isCurrentJpy(r))
    .sort((a, b) => {
      const con =
        (isConsolidatedContext(b.contextId) ? 1 : 0) -
        (isConsolidatedContext(a.contextId) ? 1 : 0);
      if (con !== 0) return con;
      return Math.abs(Number(b.value)) - Math.abs(Number(a.value));
    })
    .filter((r) => (seen.has(r.elementId) ? false : (seen.add(r.elementId), true)))
    .slice(0, limit)
    .map((r) => ({
      element_id: r.elementId,
      item_name: r.itemName,
      context: r.contextId,
      consolidated: isConsolidatedContext(r.contextId),
      value: r.value,
    }));
}

/** Extract the three headline figures from a report. Cached by docID in Upstash
 * ONLY on success (a null result is never cached, so a mapping fix takes effect
 * immediately). Fail-loud on structural errors; a clean parse with no matching
 * element returns nulls + a diagnostic `unmatched` sample. */
async function extractFinancials(docId: string): Promise<{
  sales: number | null;
  operating_income: number | null;
  net_income: number | null;
  unmatched: UnmatchedRow[];
}> {
  const cached = await finCacheGet(docId);
  if (cached) return { ...cached, unmatched: [] };
  const rows = await fetchReportRows(docId); // fail loud
  const values = extractFromRows(rows);
  const available =
    values.sales != null || values.operating_income != null || values.net_income != null;
  if (available) await finCacheSet(docId, values); // cache successes only
  return { ...values, unmatched: available ? [] : topMonetaryRows(rows, 40) };
}

/** Debug dump — the raw XBRL element rows of a company's latest report, so the
 * real element IDs for sales/operating income/net income can be confirmed from
 * fact instead of guessed. Current-period / 連結 / JPY rows are surfaced first.
 * Unprocessed; behind the same paywall as the main endpoint. */
export interface EdinetElementDump {
  doc: EdinetDoc | null;
  zip_entries?: string[];
  csv_read?: string[];
  encoding?: string;
  header_raw?: string;
  sample?: string;
  count: number;
  error?: string;
  elements: Array<{
    element_id: string;
    item_name: string;
    context: string;
    rel_year: string;
    consolidated: string;
    period_type: string;
    unit: string;
    value: string;
  }>;
}

/** Debug dump — NEVER throws. Returns ZIP entry names, the CSV(s) read, the
 * encoding, the raw header + a sample, and (best-effort) the parsed rows with
 * current/連結/JPY surfaced first — so the real element IDs can be confirmed
 * from fact even if the structured parse fails. */
export async function dumpReportElements(
  ticker: string,
  windowDays: number = FINANCIAL_WINDOW_DAYS,
  limit = 600,
): Promise<EdinetElementDump> {
  const doc = await getLatestReport(ticker, windowDays);
  if (!doc) return { doc: null, count: 0, elements: [], error: "no report in window" };
  return dumpDocElements(doc, limit);
}

/** The same dump for any one EDINET document (e.g. a 大量保有報告書). NEVER throws. */
export async function dumpDocElements(doc: EdinetDoc, limit = 600): Promise<EdinetElementDump> {
  try {
    const files = await fetchReportZip(doc.doc_id);
    const zipEntries = Object.keys(files);
    const csvNames = pickReportCsvNames(zipEntries);
    const rawText = csvNames[0] ? decodeCsv(files[csvNames[0]]) : "";
    let rows: CsvRow[] = [];
    let parseError: string | undefined;
    try {
      for (const n of csvNames) rows.push(...parseCsv(files[n]));
    } catch (e) {
      parseError = e instanceof Error ? e.message : String(e);
    }
    const score = (r: CsvRow) =>
      (r.relYear === "当期" ? 4 : 0) +
      (isConsolidatedContext(r.contextId) ? 2 : 0) +
      (r.unit.includes("円") || r.unit.toUpperCase().includes("JPY") ? 1 : 0);
    const sorted = [...rows].sort((a, b) => score(b) - score(a));
    return {
      doc,
      zip_entries: zipEntries,
      csv_read: csvNames,
      encoding: "utf-16le",
      header_raw: (rawText.split("\n")[0] ?? "").slice(0, 2000),
      sample: rawText.slice(0, 4000),
      count: rows.length,
      error: parseError,
      elements: sorted.slice(0, limit).map((r) => ({
        element_id: r.elementId,
        item_name: r.itemName,
        context: r.contextId,
        rel_year: r.relYear,
        consolidated: r.consolidated,
        period_type: r.periodType,
        unit: r.unit,
        value: r.value,
      })),
    };
  } catch (e) {
    return { doc, count: 0, elements: [], error: e instanceof Error ? e.message : String(e) };
  }
}

/** Latest real financials for a company (headline P&L from the newest report). */
export async function getCompanyFinancials(
  ticker: string,
  windowDays: number = FINANCIAL_WINDOW_DAYS,
): Promise<EdinetFinancials> {
  const sec = secCodeFor(ticker);
  const base: EdinetFinancials = {
    sec_code: sec,
    financials_available: false,
    filer_name: null,
    doc_id: null,
    doc_type_code: null,
    doc_description: null,
    submit_datetime: null,
    period: { start: null, end: null },
    unit: "JPY",
    sales: null,
    operating_income: null,
    net_income: null,
  };
  const doc = await getLatestReport(ticker, windowDays);
  if (!doc) return base;
  const meta: EdinetFinancials = {
    ...base,
    filer_name: doc.filer_name,
    doc_id: doc.doc_id,
    doc_type_code: doc.doc_type_code,
    doc_description: doc.doc_description,
    submit_datetime: doc.submit_datetime,
    period: { start: doc.period_start, end: doc.period_end },
  };
  // Extraction is disabled — serve disclosure metadata + period only, never a
  // figure. (Skips the type=5 fetch too.) See FINANCIALS_ENABLED.
  if (!FINANCIALS_ENABLED) {
    return { ...meta, financials_available: false, financials_note: FINANCIALS_PAUSED_NOTE };
  }
  const fin = await extractFinancials(doc.doc_id);
  const available = fin.sales != null || fin.operating_income != null || fin.net_income != null;
  return {
    ...meta,
    financials_available: available,
    sales: fin.sales,
    operating_income: fin.operating_income,
    net_income: fin.net_income,
    debug_unmatched: available ? undefined : fin.unmatched,
  };
}

// ── Upstash weekly cache for extracted financials (REST, no SDK) ─────────────

function upstashEnv(): { url?: string; token?: string } {
  return {
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
  };
}

async function finCacheGet(
  docId: string,
): Promise<Pick<EdinetFinancials, "sales" | "operating_income" | "net_income"> | null> {
  const { url, token } = upstashEnv();
  if (!url || !token) return null;
  try {
    const res = await fetch(`${url}/get/edinet:fin:v2:${encodeURIComponent(docId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { result?: string | null };
    return j.result ? JSON.parse(j.result) : null;
  } catch {
    return null;
  }
}

async function finCacheSet(
  docId: string,
  value: Pick<EdinetFinancials, "sales" | "operating_income" | "net_income">,
): Promise<void> {
  const { url, token } = upstashEnv();
  if (!url || !token) return;
  try {
    await fetch(
      `${url}/set/edinet:fin:v2:${encodeURIComponent(docId)}?EX=${WEEK_SECONDS}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(value),
        cache: "no-store",
      },
    );
  } catch {
    // best-effort cache; ignore
  }
}

// ── 大量保有報告書 (large-holding reports) ─────────────────────────────────────

/**
 * EDINET 書類種別コード (EDINET API 仕様書 Version 2, 2025-10, 4-1): 350 大量保有報告書 —
 * which covers the 変更報告書 too (told apart by the document description) —
 * and 360 訂正大量保有報告書 (a correction).
 */
export const LARGE_HOLDING_DOC_TYPES = ["350", "360"];
/** Default scan window for the large-holding time series. */
export const LARGE_HOLDING_WINDOW_DAYS = 180;

export type LargeHoldingKind = "initial" | "change" | "correction";

/** The kind of a large-holding report from its EDINET code and description. Pure. */
export function largeHoldingKind(code: string | null | undefined, description: string | null | undefined): LargeHoldingKind {
  const d = description ?? "";
  if (code === "360" || /訂正/.test(d)) return "correction";
  if (/変更報告書/.test(d)) return "change";
  return "initial";
}

export interface LargeHoldingFiling {
  doc_id: string;
  /**
   * initial = 大量保有報告書, change = 変更報告書 (both code 350, told apart by the
   * description), correction = 訂正大量保有報告書 (code 360).
   */
  kind: LargeHoldingKind;
  /**
   * 特例報告 (金商法 27 条の 26): judged as /api/edinet/signals does (lib/edinet-signals.ts specialBasis) — the list's
   * description, the report's 根拠条文, or for a 訂正報告書 the 根拠条文 of the report it corrects.
   */
  special_exemption: boolean;
  /** What marked it special (description / clause / original_clause), or null; see special_checked. */
  special_basis?: "description" | "clause" | "original_clause" | null;
  /** false when only the description was looked at (beyond the newest LARGE_HOLDING_CLAUSE_LIMIT reports). */
  special_checked?: boolean;
  /** On a 訂正報告書: the report it corrects (EDINET parentDocID), when the filer set it. */
  parent_doc_id?: string | null;
  doc_type_code: string;
  /** The filer: who holds the shares. */
  holder_name: string | null;
  holder_edinet_code: string | null;
  submit_datetime: string | null;
  doc_description: string | null;
  /** The report itself as PDF via the official EDINET API v2 (an EDINET key is required to fetch it). */
  pdf_api_url: string;
  /**
   * What the report says, read from its XBRL (set for the newest reports only;
   * null when the report could not be read). See parseLargeHoldingXbrl.
   */
  holding?: LargeHoldingDetail | null;
}

/** One holder in a report (a joint filing lists several). Ratios are percentages, e.g. 5.13. */
export interface LargeHoldingHolder {
  name: string | null;
  /** 提出者 (filer) or 共同保有者 (joint_holder), from the XBRL context. */
  role?: "filer" | "joint_holder" | "other";
  ratio_pct: number | null;
  shares_held: number | null;
  purpose: string | null;
  important_proposal: string | null;
  /** 取得資金合計 and 自己資金合計 as filed (yen); borrowed = funding − own (computed). */
  funding_total_jpy?: number | null;
  own_fund_jpy?: number | null;
  borrowed_jpy?: number | null;
}

/** A 大量保有報告書 / 変更報告書 as filed, from its XBRL (jplvh_cor elements of the EDINET taxonomy). */
export interface LargeHoldingDetail {
  /** 株券等保有割合, all holders together (joint holders summed), as a percentage. */
  ratio_pct: number | null;
  /** The ratio in the previous report (変更報告書); null on an initial report. */
  ratio_last_report_pct: number | null;
  /** ratio_pct − ratio_last_report_pct, in percentage points. */
  change_pt: number | null;
  shares_held: number | null;
  shares_outstanding: number | null;
  base_date: string | null;
  /** 報告義務発生日 */
  filing_requirement_date: string | null;
  /** 提出理由 on a change report (e.g. 株券等保有割合の1%以上の増減). */
  reason: string | null;
  issuer_code: string | null;
  issuer_name: string | null;
  holders: LargeHoldingHolder[];
  /** The filer's English name as the report gives it (FilerNameInEnglishDEI), if any. */
  filer_name_en?: string | null;
  /** true when the report has no 総括表 total and ratio / shares are the holders' sum (a joint filing). */
  total_computed?: boolean;
}

const LVH = "jplvh_cor:";

/** XBRL text value → plain text (tags dropped, entities decoded, spaces folded); "" and nil → null. */
function plain(v: string | null | undefined): string | null {
  if (v == null) return null;
  const t = v
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // A lone dash is how a form says "not applicable" (e.g. 提出理由 on an initial report).
  return t && !/^[-－‐―ー]+$/.test(t) ? t : null;
}

/**
 * Read a 大量保有報告書 / 変更報告書 XBRL instance. Element IDs are those of the
 * EDINET 大量保有 taxonomy, checked against the FSA's own 2026 sample instance
 * (scripts/__tests__/fixtures): the total sits in the context with no member
 * (FilingDateInstant), each holder in a …FilerLargeVolumeHolderNMember context.
 * Ratios are filed as decimals (0.0513) and returned as percentages (5.13). A
 * value that is absent or nil stays null — nothing is inferred. Pure.
 */
export function parseLargeHoldingXbrl(xml: string): LargeHoldingDetail {
  // element local name → contextRef → raw value (null for xsi:nil)
  const facts = new Map<string, Map<string, string | null>>();
  const rx = new RegExp(`<${LVH}([A-Za-z0-9]+)\\s([^>]*?)(?:/>|>([\\s\\S]*?)</${LVH}\\1>)`, "g");
  for (const m of xml.matchAll(rx)) {
    const [, name, attrs, body] = m;
    const ctx = /contextRef="([^"]+)"/.exec(attrs)?.[1];
    if (!ctx) continue;
    const nil = /xsi:nil="true"/.test(attrs);
    if (!facts.has(name)) facts.set(name, new Map());
    facts.get(name)!.set(ctx, nil ? null : (body ?? null));
  }
  const get = (name: string, ctx: string) => facts.get(name)?.get(ctx) ?? null;
  const num = (v: string | null) => {
    if (v == null || v.trim() === "") return null;
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  };
  const pct = (v: string | null) => {
    const n = num(v);
    return n == null ? null : Number((n * 100).toFixed(4));
  };
  // The total: the instant context with no member. Holders: …FilerLargeVolumeHolder<N>Member.
  const contexts = new Set<string>();
  for (const m of facts.values()) for (const c of m.keys()) contexts.add(c);
  const total = [...contexts].find((c) => !/Member$/.test(c) && /^FilingDateInstant/.test(c)) ?? "FilingDateInstant";
  // Every holder: 提出者 (…FilerLargeVolumeHolder<N>Member) first, then 共同保有者 (…JointHolder<N>Member) — any
  // member context that names a holder. Reading only the filers dropped the joint holders (川上塗料, マブチモーター).
  const roleOf = (c: string): "filer" | "joint_holder" | "other" =>
    /FilerLargeVolumeHolder\d*Member$/.test(c) ? "filer" : /JointHolder\d*Member$/.test(c) ? "joint_holder" : "other";
  const rank = { filer: 0, joint_holder: 1, other: 2 } as const;
  const numOf = (c: string) => Number(/(\d+)Member$/.exec(c)?.[1] ?? 0);
  const holderCtx = [...contexts]
    .filter((c) => c !== total && /Member$/.test(c) && get("Name", c) != null)
    .sort((a, b) => rank[roleOf(a)] - rank[roleOf(b)] || numOf(a) - numOf(b) || a.localeCompare(b));

  // A report with one holder has no 総括表: its ratio and shares are only in that holder's context.
  const sole = holderCtx.length === 1 ? holderCtx[0] : null; // one holder and no 総括表
  const tot = (name: string) => get(name, total) ?? (sole ? get(name, sole) : null);
  // A joint filing without a 総括表 total: the holders' sum, marked computed (signals showed null here, #96).
  const sum = (name: string, f: (v: string | null) => number | null) => {
    if (holderCtx.length < 2) return null;
    const vals = holderCtx.map((c) => f(get(name, c)));
    return vals.some((v) => v == null) ? null : Number(vals.reduce((a, b) => a! + b!, 0)!.toFixed(4));
  };
  const filedRatio = pct(tot("HoldingRatioOfShareCertificatesEtc"));
  const ratio = filedRatio ?? sum("HoldingRatioOfShareCertificatesEtc", pct);
  const last = pct(tot("HoldingRatioOfShareCertificatesEtcPerLastReport")) ?? (filedRatio == null ? sum("HoldingRatioOfShareCertificatesEtcPerLastReport", pct) : null);
  const amount = (name: string, c: string) => num(get(name, c));
  return {
    ratio_pct: ratio,
    ratio_last_report_pct: last,
    change_pt: ratio != null && last != null ? Number((ratio - last).toFixed(4)) : null,
    ...(filedRatio == null && ratio != null ? { total_computed: true } : {}),
    filer_name_en: plain(get("FilerNameInEnglishDEI", total)),
    shares_held: num(tot("TotalNumberOfStocksEtcHeld")) ?? (filedRatio == null ? sum("TotalNumberOfStocksEtcHeld", num) : null),
    shares_outstanding: num(tot("TotalNumberOfOutstandingStocksEtc")),
    base_date: plain(tot("BaseDate")),
    filing_requirement_date: plain(get("DateWhenFilingRequirementAroseCoverPage", total)),
    reason: plain(get("ReasonForFilingChangeReportCoverPage", total)),
    issuer_code: plain(get("SecurityCodeOfIssuer", total)),
    issuer_name: plain(get("NameOfIssuer", total)),
    holders: holderCtx.map((c) => ({
      name: plain(get("Name", c)),
      role: roleOf(c),
      ratio_pct: pct(get("HoldingRatioOfShareCertificatesEtc", c)),
      shares_held: num(get("TotalNumberOfStocksEtcHeld", c)),
      purpose: plain(get("PurposeOfHolding", c)),
      important_proposal: plain(get("ActOfMakingImportantProposalEtc", c)),
      funding_total_jpy: amount("TotalAmountOfFundingForAcquisition", c),
      own_fund_jpy: amount("AmountOfOwnFund", c),
      borrowed_jpy: (() => {
        const t = amount("TotalAmountOfFundingForAcquisition", c);
        const o = amount("AmountOfOwnFund", c);
        return t != null && o != null ? t - o : null;
      })(),
    })),
  };
}

/**
 * The cover page of a large-holding XBRL instance: 根拠条文 (ClauseOfStipulationCoverPage, e.g. 法第27条の23第１項, or
 * 法第27条の26 for the special regime) and the document title. Pure; null when absent.
 */
export function parseLargeHoldingCover(xml: string): { clause: string | null; title: string | null } {
  const one = (name: string) => {
    const m = new RegExp(`<${LVH}${name}\\s[^>]*?contextRef="FilingDateInstant"[^>]*>([\\s\\S]*?)</${LVH}${name}>`).exec(xml);
    return plain(m?.[1] ?? null);
  };
  return { clause: one("ClauseOfStipulationCoverPage"), title: one("DocumentTitleCoverPage") };
}

/** The XBRL instance of one EDINET document (type=1 ZIP → XBRL/PublicDoc/*.xbrl), cached weekly. */
/** Every file of a document's type=1 ZIP (XBRL instance, inline XBRL pages, the filer's taxonomy), cached weekly. */
export async function fetchXbrlZip(docId: string): Promise<Record<string, Uint8Array>> {
  const url = `${BASE}/documents/${encodeURIComponent(docId)}?type=1&Subscription-Key=${encodeURIComponent(apiKey())}`;
  const body = await edinetFetch(url, { revalidate: WEEK_SECONDS, tag: `edinet-doc1-${docId}`, want: "zip" });
  if (!body || body.kind !== "zip") throw new Error(`EDINET type=1: no XBRL for ${docId}`);
  const { unzipSync } = await import("fflate");
  return unzipSync(body.bytes);
}

export async function fetchXbrlInstance(docId: string): Promise<string> {
  const files = await fetchXbrlZip(docId);
  const { strFromU8 } = await import("fflate");
  const name = Object.keys(files).find((n) => /PublicDoc\/[^/]+\.xbrl$/.test(n));
  if (!name) throw new Error(`no XBRL instance in ${docId}`);
  return strFromU8(files[name]);
}

/**
 * English standard labels of a filer's own elements, from its taxonomy's _lab-en.xml (element id prefix:local →
 * label). Empty when the filer gave none. Pure.
 */
export function parseLabEn(xml: string): Map<string, string> {
  const locs = new Map<string, string>(); // xlink:label → element id
  for (const m of xml.matchAll(/<link:loc\b[^>]*>/g)) {
    const href = /xlink:href="[^"#]*#([^"]+)"/.exec(m[0])?.[1];
    const label = /xlink:label="([^"]+)"/.exec(m[0])?.[1];
    if (!href || !label) continue;
    const local = href.endsWith(`_${label}`) ? label : href.split("_").pop()!;
    locs.set(label, `${href.slice(0, href.length - local.length - 1)}:${local}`);
  }
  const texts = new Map<string, string>(); // resource label → text (standard role only)
  for (const m of xml.matchAll(/<link:label\b([^>]*)>([\s\S]*?)<\/link:label>/g)) {
    if (!/xlink:role="http:\/\/www\.xbrl\.org\/2003\/role\/label"/.test(m[1])) continue;
    const id = /xlink:label="([^"]+)"/.exec(m[1])?.[1];
    if (id) texts.set(id, m[2].replace(/\s+/g, " ").trim());
  }
  const out = new Map<string, string>();
  for (const m of xml.matchAll(/<link:labelArc\b[^>]*>/g)) {
    const from = /xlink:from="([^"]+)"/.exec(m[0])?.[1];
    const to = /xlink:to="([^"]+)"/.exec(m[0])?.[1];
    const el = from ? locs.get(from) : undefined;
    const text = to ? texts.get(to) : undefined;
    if (el && text && !out.has(el)) out.set(el, text);
  }
  return out;
}

/** How many of the newest reports get their XBRL read per call (each is one EDINET request, cached weekly). */
export const LARGE_HOLDING_DETAIL_LIMIT = 5;
/** How many of the newest reports get their 根拠条文 read to tell 特例報告 apart (each XBRL cached weekly). */
export const LARGE_HOLDING_CLAUSE_LIMIT = 40;

export interface LargeHoldings {
  sec_code: string;
  /** The company's own EDINET code, read off its own filings in the window; null if none was filed there. */
  issuer_edinet_code: string | null;
  issuer_name: string | null;
  /** Newest first. Withdrawn (取下げ) reports are left out. */
  filings: LargeHoldingFiling[];
}

/**
 * The large-holding reports filed on one company, from EDINET document lists.
 * Pure: the company's EDINET code comes from any document it filed itself
 * (matched by securities code), then every 350 / 360 whose 発行者 is that code.
 * Only list fields are used — nothing is read out of the reports' XBRL.
 */
export function largeHoldingsFromDocs(docs: EdinetDoc[], ticker: string, issuerEdinet: string | null = null): LargeHoldings {
  const sec = secCodeFor(ticker);
  const own = docs.find((d) => d.sec_code === sec && d.edinet_code);
  // An investment corporation's documents carry no 証券コード: its EDINET code is given (fund code list).
  const issuer = own?.edinet_code ?? issuerEdinet;
  const seen = new Set<string>();
  const filings: LargeHoldingFiling[] = [];
  if (issuer) {
    for (const d of docs) {
      if (d.withdrawn || !d.doc_id || seen.has(d.doc_id)) continue;
      if (!d.doc_type_code || !LARGE_HOLDING_DOC_TYPES.includes(d.doc_type_code)) continue;
      if (d.issuer_edinet_code !== issuer) continue;
      seen.add(d.doc_id);
      filings.push({
        doc_id: d.doc_id,
        kind: largeHoldingKind(d.doc_type_code, d.doc_description),
        special_exemption: /特例対象株券等/.test(d.doc_description ?? ""),
        parent_doc_id: d.parent_doc_id ?? null,
        doc_type_code: d.doc_type_code,
        holder_name: d.filer_name,
        holder_edinet_code: d.edinet_code,
        submit_datetime: d.submit_datetime,
        doc_description: d.doc_description,
        pdf_api_url: `${BASE}/documents/${encodeURIComponent(d.doc_id)}?type=2`,
      });
    }
  }
  filings.sort((a, b) => (b.submit_datetime ?? "").localeCompare(a.submit_datetime ?? ""));
  return { sec_code: sec, issuer_edinet_code: issuer, issuer_name: own?.filer_name ?? null, filings };
}

/** The large-holding time series for one company over the last `windowDays` of EDINET lists (each list cached weekly). */
/** The last `windowDays` calendar days (UTC), newest first. */
function windowDates(windowDays: number): string[] {
  const today = new Date();
  const dates: string[] = [];
  for (let i = 0; i < windowDays; i++) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() - i);
    dates.push(ymd(d));
  }
  return dates;
}

/** One line of the free large-holding list: who filed, when, and which kind of report. Nothing from inside the report. */
export interface LargeHoldingListRow {
  filer: string | null;
  filed: string | null;
  kind: LargeHoldingKind;
  document: string | null;
}

/**
 * The FREE list of large-holding reports on one company (MCP large_holdings): filer, date and kind of report only,
 * read off EDINET's document lists. The contents (holding ratio, purpose, shares, joint holders) are not read here:
 * they are the per-call /api/edinet/{code} and /api/edinet/company/{code}. Pure over the lists.
 */
export function largeHoldingListOf(lh: LargeHoldings): { issuer_name: string | null; count: number; filings: LargeHoldingListRow[] } {
  return {
    issuer_name: lh.issuer_name,
    count: lh.filings.length,
    filings: lh.filings.map((f) => ({ filer: f.holder_name, filed: f.submit_datetime, kind: f.kind, document: f.doc_description })),
  };
}

export async function getLargeHoldingList(ticker: string, windowDays: number = LARGE_HOLDING_WINDOW_DAYS) {
  return largeHoldingListOf(largeHoldingsFromDocs(await fetchDateLists(windowDates(windowDays)), ticker, null));
}

export async function getLargeHoldings(
  ticker: string,
  windowDays: number = LARGE_HOLDING_WINDOW_DAYS,
  opts: { issuerEdinet?: string | null; detailLimit?: number } = {},
): Promise<LargeHoldings> {
  const detailLimit = opts.detailLimit ?? LARGE_HOLDING_DETAIL_LIMIT;
  const lh = largeHoldingsFromDocs(await fetchDateLists(windowDates(windowDays)), ticker, opts.issuerEdinet ?? null);
  // Read the newest reports: what the newest five say, and every one's 根拠条文 (特例報告 or not, as signals judges it).
  const toRead = lh.filings.slice(0, LARGE_HOLDING_CLAUSE_LIMIT);
  for (let k = 0; k < toRead.length; k += 6) {
    await Promise.all(
      toRead.slice(k, k + 6).map(async (f, n) => {
        let clause: string | null = null;
        let original: string | null = null;
        try {
          const xml = await fetchXbrlInstance(f.doc_id);
          clause = parseLargeHoldingCover(xml).clause;
          if (k + n < detailLimit) f.holding = parseLargeHoldingXbrl(xml);
        } catch {
          if (k + n < detailLimit) f.holding = null;
        }
        if (f.kind === "correction" && f.parent_doc_id) {
          try {
            original = parseLargeHoldingCover(await fetchXbrlInstance(f.parent_doc_id)).clause;
          } catch {
            original = null;
          }
        }
        f.special_basis = specialBasis({ kind: f.kind, doc_description: f.doc_description, clause, original_clause: original, holding: null });
        f.special_exemption = f.special_basis != null;
        f.special_checked = true;
      }),
    );
  }
  for (const f of lh.filings.slice(LARGE_HOLDING_CLAUSE_LIMIT)) {
    f.special_basis = f.special_exemption ? "description" : null;
    f.special_checked = false;
  }
  return lh;
}
