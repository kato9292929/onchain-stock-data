/**
 * What /docs/edinet, /x402 and /edinet show about the five paid EDINET endpoints: price, parameters, a curl line, a
 * shortened real response and the table of fields. One place, so the pages, the 402 description (lib/edinet-discovery.ts)
 * and /.well-known/x402.json say the same thing. scripts/__tests__/edinet-doc-pages.test.mjs checks the examples and
 * the field tables against what the code returns, so a renamed field fails the test.
 *
 * Examples: Toyota (7203) and two days of filings, shortened. Values from EDINET's own filings are as written; a value
 * written "…" was cut for length. Every example below is from production on the date given in `example_from`.
 */
import { EDINET_DESCRIPTIONS } from "./edinet-discovery";

export type EdinetRouteKey = keyof typeof EDINET_DESCRIPTIONS;
import { EDINET_PRICE_JPYC, EDINET_PRICE_UNITS, PER_CALL_PRICE, PUBLIC_BASE_URL, THEME_CALL_PRICE } from "./x402";

export const BASE = PUBLIC_BASE_URL;

const usdc = (units: string) => (Number(units) / 1e6).toString();

export interface Param {
  name: string;
  in: "path" | "query";
  type: string;
  required: boolean;
  description: string;
  example: string;
}
export interface Field {
  /** Dotted path in the JSON; [] marks an array item. */
  name: string;
  type: string;
  description: string;
  example: string;
}
export interface EndpointDoc {
  key: EdinetRouteKey;
  method: "GET";
  path: string;
  /** The same text as the 402 response's resource.description and /.well-known/x402.json. */
  description: string;
  usdc: string;
  jpyc: string | null;
  /** What the buyer gets for free when there is nothing to sell. */
  when_empty: string;
  params: Param[];
  curl: string;
  example_from: string;
  example: Record<string, unknown>;
  /** Top-level fields the response also carries that the example leaves out for length. */
  also_returned: string[];
  fields: Field[];
  notes: string[];
}

const CODE: Param = {
  name: "code",
  in: "path",
  type: "string",
  required: true,
  description: "Tokyo Stock Exchange securities code, 4 characters (digits, or digits and a capital letter)",
  example: "7203, 215A",
};
const DATE: Param = {
  name: "date",
  in: "query",
  type: "string (YYYY-MM-DD)",
  required: false,
  description: "The day the documents were filed on EDINET (Japan time). Without it, the latest business day.",
  example: "2026-12-01",
};

const COMPANY_REF = { code: "7203", name_en: "TOYOTA MOTOR CORPORATION", name_ja: "トヨタ自動車株式会社" };

/** Toyota's FY2026/3 annual securities report as read in production on 2026-12-05 (fixture edinet-financials-7203-placed.json). */
const FIN_REVENUE = {
  label: "Revenue / net sales",
  unit: "JPY mn",
  scope: "Consolidated",
  values: { "FY2022/3": "31379507", "FY2023/3": "37154298", "FY2024/3": "45095325", "FY2025/3": "48036704", "FY2026/3": "50684952" },
};
const FIN_ROE = {
  unit: "%",
  scope: "Consolidated",
  computed: false,
  values: { "FY2022/3": "11.5", "FY2023/3": "9.0", "FY2024/3": "15.8", "FY2025/3": "13.6", "FY2026/3": "10.1" },
};
const FIN_ROA = {
  unit: "%",
  computed: true,
  formula: "net_income_parent / average of total_assets at the start and end of the year × 100",
  values: { "FY2022/3": null, "FY2023/3": "3.45", "FY2024/3": "6.02", "FY2025/3": "5.19", "FY2026/3": "3.87" },
};
const PERIODS = ["FY2022/3", "FY2023/3", "FY2024/3", "FY2025/3", "FY2026/3"];
const REPORT = { type: "Annual securities report", type_ja: "有価証券報告書", submitted: "2026-06-18", fiscal_year_end: "2026-03-31", accounting_standard: "IFRS" };

const FIELD_TYPES = "figures.<key> and ratios.<key>: { unit, scope?, computed?, formula?, values: { <period>: string | null } }";

export const ENDPOINTS: EndpointDoc[] = [
  {
    key: "company",
    method: "GET",
    path: "/api/edinet/company/{code}",
    description: EDINET_DESCRIPTIONS.company,
    usdc: usdc(EDINET_PRICE_UNITS.company),
    jpyc: EDINET_PRICE_JPYC.company,
    when_empty: "404 no_documents (no filing of any of these kinds): not charged",
    params: [CODE],
    curl: `curl -i ${BASE}/api/edinet/company/7203`,
    example_from: "2026-12-08 (events) and 2026-12-05 (financials)",
    example: {
      text: "# TOYOTA MOTOR CORPORATION (7203) — from its filings on EDINET (Japan's FSA), as of 2026-12-08 (Japan time)\n\n## Tender offers (last 365 days)\n\n…\n\n## Financials (latest annual securities report)\n\n…",
      company: COMPANY_REF,
      financials: { report: REPORT, periods: PERIODS, figures: { revenue: FIN_REVENUE }, ratios: { roe: FIN_ROE }, notes: ["Amounts in JPY millions (the filed yen value / 1,000,000); per-share values in yen; ratios in percent.", "…"], source: { pipeline: "edinet-financials-v4" } },
      buybacks: {
        unit: { shares: "shares", jpy: "JPY (yen, as filed)" },
        buybacks: [
          {
            resolved_by: "board",
            resolved_on: "2026-08-04",
            period: { start: "2026-08-05", end: "2027-08-04" },
            resolutions: ["2026-08-04", "2026-11-05"],
            cap: { shares: "610000000", jpy: "1300000000000" },
            cap_history: [{ shares: "500000000", jpy: "1000000000000", last_reported: "2026-10-31" }],
            cumulative: { as_of: "2026-11-30", shares: "108933600", jpy: "…" },
            progress_pct: "17.86",
            latest_doc_id: "S100ZNA2",
          },
        ],
        source: { pipeline: "edinet-buybacks-v4" },
      },
      tender_offers: {
        tender_offers: [
          {
            ref: "T1",
            offeror: COMPANY_REF,
            subject: COMPANY_REF,
            offeror_type: "the subject itself (self tender offer)",
            relation_to_subject: null,
            status: "result reported: completed",
            price: [{ per: "share", jpy: "2725", as_written: "…" }],
            period: { start: "2026-11-06", end: "2026-12-07", business_days: "…" },
            delisting_expected: null,
            squeeze_out: null,
            result: { outcome: "completed", filed: "2026-12-08" },
            filings: { latest_doc_id: "S100ZMOJ" },
          },
        ],
        source: { pipeline: "edinet-tender-offers-v3" },
      },
      large_shareholders: {
        window_days: 365,
        total: 3,
        filings: [
          {
            filed: "2026-05-27",
            kind: "change",
            holder: { name_en: "TOYOTA INDUSTRIES CORPORATION", name_ja: "株式会社豊田自動織機" },
            ratio_pct: 1.59,
            ratio_previous_pct: 9.13,
            change_pt: -7.54,
            joint_holders: [{ name: "…", role: "filer", ratio_pct: "…" }, "…"],
            purpose: { categories: ["…"], as_written: "…" },
            reason: "…",
            obligation_date: "2026-05-25",
            doc_id: "S100Y6H1",
            url: "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100Y6H1.pdf",
          },
        ],
        source: { pipeline: "edinet-large-holders-v1" },
      },
      extraordinary: {
        reports: [
          {
            filed: "2026-06-15",
            type: "Extraordinary report",
            reasons: [{ reason: "Event with significant effects on financial position, operating results and cash flows", reason_ja: "…", contents: "…" }],
            doc_id: "S100YBTK",
          },
        ],
        source: { pipeline: "edinet-extraordinary-v4" },
      },
      source: { provider: "EDINET (Financial Services Agency, Japan)", attribution: "…", terms: "…", edited: "…", pipeline: "edinet-company-v1" },
    },
    also_returned: [],
    fields: [
      { name: "text", type: "string", description: "Everything below as one English text (Markdown), one section per kind.", example: "# TOYOTA MOTOR CORPORATION (7203) — …" },
      { name: "company", type: "object", description: "code, name_en (EDINET's English name, else the company's own), name_ja; name_romaji when there is no English name.", example: '{"code":"7203","name_en":"TOYOTA MOTOR CORPORATION",…}' },
      { name: "financials", type: "object | null", description: "The same body as /api/edinet/financials/{code} without its text. null for a J-REIT and when no annual securities report was filed in the last 400 days.", example: "see financials" },
      { name: "buybacks", type: "object | null", description: "Share buybacks in the last 180 days: one row per resolution, months bought, cumulative and progress against the cap. null when none.", example: "see example" },
      { name: "buybacks.buybacks[].progress_pct", type: "string | null", description: "Cumulative shares bought / cap, in percent.", example: "21.79" },
      { name: "tender_offers", type: "object | null", description: "Tender offers by or for the company in the last 365 days, one card per offer. null when none.", example: "see example" },
      { name: "tender_offers.tender_offers[].status", type: "string | null", description: "open / open, period ends today / period ended, no result report yet / result reported: <outcome> / withdrawn.", example: "result reported: completed" },
      { name: "tender_offers.tender_offers[].price", type: "array", description: "Offer price per share (or unit / right), in yen, with the sentence it was read from.", example: '[{"per":"share","jpy":"2725",…}]' },
      { name: "tender_offers.tender_offers[].period", type: "object | null", description: "start, end (YYYY-MM-DD) and business_days of the current offer period.", example: '{"start":"2026-11-06","end":"2026-12-07",…}' },
      { name: "large_shareholders", type: "object | null", description: "Large shareholding reports (the 5% rule) on the company in the last 365 days, corrections merged into the report they correct. null when none.", example: "see example" },
      { name: "large_shareholders.filings[].ratio_pct", type: "number | null", description: "Holding ratio of the filer and joint holders together, in percent.", example: "1.59" },
      { name: "large_shareholders.filings[].change_pt", type: "number | null", description: "Change from the previous report, in percentage points.", example: "-7.54" },
      { name: "extraordinary", type: "object | null", description: "Extraordinary reports in the last 365 days: each reason (EDINET taxonomy's English label) and what it says.", example: "see example" },
      { name: "extraordinary.reports[].reasons", type: "array | null", description: "reason (English), reason_ja, contents (dates, amounts, results, as read). null when the report could not be read.", example: '[{"reason":"Event with significant effects …",…}]' },
      { name: "source", type: "object", description: "provider, attribution (PDL1.0, in Japanese as the license requires), terms, edited, processed_by, pipeline.", example: '{"provider":"EDINET (Financial Services Agency, Japan)",…}' },
    ],
    notes: [
      "company or financials: /company returns every kind for one company in one call; /financials returns the financials only, for less.",
      "J-REITs: financials is null (an investment corporation's summary table is not tagged item by item). buybacks, tender_offers, large_shareholders and extraordinary are returned as for any company.",
      "A part EDINET could not serve fails the whole call (502, not charged) rather than returning an incomplete answer.",
    ],
  },
  {
    key: "financials",
    method: "GET",
    path: "/api/edinet/financials/{code}",
    description: EDINET_DESCRIPTIONS.financials,
    usdc: usdc(EDINET_PRICE_UNITS.financials),
    jpyc: EDINET_PRICE_JPYC.financials,
    when_empty: "404 no_annual_report (none in the last 400 days): not charged",
    params: [CODE, { name: "as_filed", in: "query", type: "1", required: false, description: "Return every item of the table as the report shows it, instead of the common keys. Same price.", example: "1" }],
    curl: `curl -i ${BASE}/api/edinet/financials/7203`,
    example_from: "2026-12-05",
    example: {
      text: "TOYOTA MOTOR CORPORATION (7203) — financials from its annual securities report … (IFRS) …",
      company: COMPANY_REF,
      report: REPORT,
      periods: PERIODS,
      figures: { revenue: FIN_REVENUE, net_income_parent: { label: "Net income attributable to owners of the parent", unit: "JPY mn", scope: "Consolidated", values: { "FY2026/3": "3848098", "…": "…" } }, ordinary_income: null },
      ratios: { roe: FIN_ROE, roa: FIN_ROA },
      notes: ["Amounts in JPY millions (the filed yen value / 1,000,000); per-share values in yen; ratios in percent.", "…"],
      source: { provider: "EDINET (Financial Services Agency, Japan)", doc_id: "…", url: "…", pipeline: "edinet-financials-v4", mapping: { revenue: { element_id: "…" } }, as_filed: "/api/edinet/financials/7203?as_filed=1 returns every item of the table as the report shows it" },
    },
    also_returned: [],
    fields: [
      { name: "text", type: "string", description: "The table and ratios as one English text.", example: "TOYOTA MOTOR CORPORATION (7203) — …" },
      { name: "company", type: "object", description: "code, name_en, name_ja (name_romaji when there is no English name).", example: '{"code":"7203",…}' },
      { name: "report", type: "object", description: "type, type_ja, submitted, fiscal_year_end, accounting_standard (Japanese GAAP / IFRS / US GAAP).", example: '{"submitted":"2026-06-18","accounting_standard":"IFRS",…}' },
      { name: "periods", type: "string[]", description: "The fiscal years the report shows, oldest first (FY<year>/<month of year end>).", example: '["FY2022/3", …, "FY2026/3"]' },
      { name: "figures", type: "object", description: `revenue, operating_income, ordinary_income, pretax_income, net_income_parent, total_assets, equity, operating_cf, investing_cf, financing_cf, cash, eps, bps, dps, employees. ${FIELD_TYPES}. null when the report does not carry the item.`, example: '{"revenue":{"unit":"JPY mn","values":{"FY2026/3":"50684952",…}},…}' },
      { name: "ratios", type: "object", description: "roe, roa, operating_margin, equity_ratio, payout_ratio, revenue_growth, net_income_growth, revenue_cagr_3y, net_income_cagr_3y. computed: true when calculated here (formula given); otherwise the report's own.", example: '{"roe":{"computed":false,"values":{"FY2026/3":"10.1",…}},…}' },
      { name: "notes", type: "string[]", description: "Units and how to read null.", example: '["Amounts in JPY millions …", …]' },
      { name: "source", type: "object", description: "provider, attribution, terms, edited, doc_id and url of the report, verification, keys, mapping (element and row heading used for each key), as_filed.", example: '{"doc_id":"S100…","mapping":{…},…}' },
    ],
    notes: ["Amounts are JPY millions; per-share values are yen; values are strings so no precision is lost.", "Every value is returned only after it was found on the report's inline XBRL pages in the column of its year."],
  },
  {
    key: "text",
    method: "GET",
    path: "/api/edinet/text/{code}",
    description: EDINET_DESCRIPTIONS.text,
    usdc: usdc(EDINET_PRICE_UNITS.text),
    jpyc: EDINET_PRICE_JPYC.text,
    when_empty:
      "Without section: the free list (each item's heading, length, whether its English is kept, URL). 404 no_annual_report / section_not_in_report, 400 bad_section, 503 not_accepted_this_month (the month's translation budget is used up and the item's English is not kept yet), 409 lightning_not_yet (L402 before the item's English is kept): all before any 402, not charged. 503 translation_incomplete after payment: not settled, not charged",
    params: [
      CODE,
      { name: "section", in: "query", type: "issues | risks | mdna", required: false, description: "The item: issues = 経営方針、経営環境及び対処すべき課題等, risks = 事業等のリスク, mdna = 経営者による財政状態、経営成績及びキャッシュ・フローの状況の分析. Without it, the free list.", example: "risks" },
    ],
    curl: `curl -i '${BASE}/api/edinet/text/7203?section=risks'`,
    example_from: "2026-12-28",
    example: {
      text: "# TOYOTA MOTOR CORPORATION (7203) — Business risks\n\nFrom its annual securities report for the period ended 2026-03-31, filed 2026-06-18 …",
      company: COMPANY_REF,
      report: { type: "Annual securities report", type_ja: "有価証券報告書", submitted: "2026-06-18", period_end: "2026-03-31" },
      section: { section: "risks", label_ja: "事業等のリスク", label_en: "Business risks", element_id: "jpcrp_cor:BusinessRisksTextBlock" },
      paragraphs: [{ ja: "…", en: "…", status: "translated" }, "…"],
      chars: 20000,
      translated_ratio: 1,
      source: { provider: "EDINET (Financial Services Agency, Japan)", doc_id: "S100…", pdf_url: "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100….pdf", element_id: "jpcrp_cor:BusinessRisksTextBlock", translation: "Machine translation by Claude …", pipeline: "edinet-text-v1" },
    },
    also_returned: [],
    fields: [
      { name: "text", type: "string", description: "The item in English, headed by company, code, item, period and filing date; a paragraph whose English did not carry every number is given in Japanese, marked [Japanese only].", example: "# TOYOTA MOTOR CORPORATION (7203) — Business risks …" },
      { name: "company", type: "object", description: "code, name_en, name_ja.", example: '{"code":"7203",…}' },
      { name: "report", type: "object", description: "type, type_ja, submitted, period_end.", example: '{"submitted":"2026-06-18",…}' },
      { name: "section", type: "object", description: "section, label_ja, label_en (the EDINET taxonomy's standard labels), element_id.", example: '{"section":"risks",…}' },
      { name: "paragraphs[].ja", type: "string", description: "The paragraph as written (a table: one tab-separated line per row).", example: "…" },
      { name: "paragraphs[].en", type: "string | null", description: "Its machine translation; null when status is not translated.", example: "…" },
      { name: "paragraphs[].status", type: "string", description: "translated, numbers_differ (the English did not carry every number of the original, even on a second try: Japanese only), or untranslated.", example: "translated" },
      { name: "chars", type: "integer", description: "Characters of the item in Japanese.", example: "20000" },
      { name: "translated_ratio", type: "number", description: "The share of those characters with English (sold only at 0.9 or more).", example: "1" },
      { name: "source", type: "object", description: "provider, attribution, terms, edited, processed_by, doc_id, pdf_url, element_id, translation note, model, pipeline.", example: '{"element_id":"jpcrp_cor:BusinessRisksTextBlock",…}' },
    ],
    notes: [
      "The report is the company's latest 有価証券報告書 on EDINET (its correction where one was filed). Each item is the report's text block for that item, as written: nothing summarized, scored or left out.",
      "English is made only for items someone buys, once per paragraph, and kept: the first buyer of an item may wait up to about 30 seconds.",
    ],
  },
  {
    key: "large_holdings",
    method: "GET",
    path: "/api/edinet/{code}",
    description: EDINET_DESCRIPTIONS.large_holdings,
    usdc: PER_CALL_PRICE.usdc.toString(),
    jpyc: EDINET_PRICE_JPYC.large_holdings,
    when_empty: "404 no_large_holding_reports or no_disclosure: not charged",
    params: [CODE, { name: "days", in: "query", type: "integer 1–400", required: false, description: "Window in days, counted back from today. Default 180.", example: "365" }],
    curl: `curl -i "${BASE}/api/edinet/7203?days=365"`,
    example_from: "2026-12-08",
    example: {
      code: "7203",
      sec_code: "72030",
      issuer_edinet_code: "E02144",
      issuer_name: "トヨタ自動車株式会社",
      issuer_name_en: "TOYOTA MOTOR CORPORATION",
      window_days: 365,
      count: 3,
      latest: {
        submit_datetime: "2026-05-27 …",
        kind: "change",
        holder_name: "株式会社豊田自動織機",
        holder_name_en: "TOYOTA INDUSTRIES CORPORATION",
        ratio_pct: 1.59,
        ratio_last_report_pct: 9.13,
        change_pt: -7.54,
        purpose: "…",
        doc_id: "S100Y6H1",
      },
      filings: [
        {
          doc_id: "S100Y6H1",
          kind: "change",
          special_exemption: false,
          doc_type_code: "350",
          holder_name: "株式会社豊田自動織機",
          holder_name_en: "TOYOTA INDUSTRIES CORPORATION",
          holder_edinet_code: "E01514",
          submit_datetime: "2026-05-27 …",
          doc_description: "変更報告書",
          pdf_api_url: "https://api.edinet-fsa.go.jp/api/v2/documents/S100Y6H1?type=2",
          holding: { ratio_pct: 1.59, ratio_last_report_pct: 9.13, change_pt: -7.54, base_date: "2026-05-25", holders: [{ name: "株式会社豊田自動織機", name_en: "TOYOTA INDUSTRIES CORPORATION", role: "filer", ratio_pct: "…" }, "…"] },
        },
      ],
      holding_read: 3,
    },
    also_returned: ["source", "edited", "processed_by", "pipeline", "fetched_via", "cache", "names_en_source", "note"],
    fields: [
      { name: "code", type: "string", description: "The securities code asked for.", example: "7203" },
      { name: "issuer_edinet_code", type: "string", description: "The company's EDINET code.", example: "E02144" },
      { name: "issuer_name_en", type: "string | null", description: "EDINET's English name of the company.", example: "TOYOTA MOTOR CORPORATION" },
      { name: "window_days", type: "number", description: "The window used.", example: "365" },
      { name: "count", type: "number", description: "Reports found in the window.", example: "3" },
      { name: "latest", type: "object | null", description: "The newest report that could be read: holder, ratio now and before, change, purpose.", example: '{"ratio_pct":1.59,"change_pt":-7.54,…}' },
      { name: "filings[].kind", type: "string", description: "initial (first time over 5%), change, or correction.", example: "change" },
      { name: "filings[].holder_name_en", type: "string | null", description: "The filer's English name (EDINET code list); null when it has none.", example: "TOYOTA INDUSTRIES CORPORATION" },
      { name: "filings[].holding", type: "object | null", description: "Read from the report's XBRL for the 5 newest reports: ratio_pct, ratio_last_report_pct, change_pt, shares_held, shares_outstanding, base_date, reason, and each holder's ratio, shares, purpose and important proposals. A value not in the filing is null.", example: '{"ratio_pct":1.59,…}' },
      { name: "filings[].pdf_api_url", type: "string", description: "The report as PDF through the EDINET API (an EDINET key is needed to fetch it).", example: "https://api.edinet-fsa.go.jp/api/v2/documents/S100Y6H1?type=2" },
    ],
    notes: ["The default window is 180 days: Toyota's latest report (2026-05-27) needs days=365."],
  },
  {
    key: "signals",
    method: "GET",
    path: "/api/edinet/signals",
    description: EDINET_DESCRIPTIONS.signals,
    usdc: THEME_CALL_PRICE.usdc.toString(),
    jpyc: EDINET_PRICE_JPYC.signals,
    when_empty: "200 with signals: [] when no report matches the filters: free",
    params: [DATE],
    curl: `curl -i "${BASE}/api/edinet/signals?date=2026-12-02"`,
    example_from: "2026-12-02",
    example: {
      date: "2026-12-02",
      total: 66,
      excluded: 2,
      unreadable: 0,
      hits: 18,
      rules: { excluded: { special_exemption: "…", dealer_inventory: "…" }, kept: { new_5pct: "…", purpose_flag: "…", big_increase: "…", crossed_10pct: "…" } },
      signals: [
        {
          code: "166A",
          company_name: "株式会社タスキホールディングス",
          company_name_en: "TASUKI Holdings Inc.",
          holder_name: "株式会社ＮＡＮＫＡＩ",
          holder_name_en: null,
          submit_datetime: "2026-12-02 09:09",
          filing_requirement_date: "2026-11-25",
          doc_id: "S100ZJ9B",
          kind: "initial",
          reasons: ["new_5pct", "purpose_flag"],
          ratio_pct: 21.12,
          ratio_last_report_pct: null,
          change_pt: null,
          shares_held: 13037020,
          holders: [{ name: "株式会社ＮＡＮＫＡＩ", name_en: null, role: "filer", ratio_pct: 21.12, shares_held: 13037020, purpose: "…", important_proposal: null }],
        },
      ],
      left_out: [{ doc_id: "S100ZLBP", holder_name: "野村アセットマネジメント株式会社", kind: "change", excluded: "special_exemption", special_basis: "clause", read_error: null }],
    },
    also_returned: ["source", "edited", "processed_by", "pipeline", "names_en_source"],
    fields: [
      { name: "date", type: "string", description: "The filing day.", example: "2026-12-02" },
      { name: "total", type: "number", description: "Large shareholding reports filed that day.", example: "66" },
      { name: "excluded", type: "number", description: "Left out by rules.excluded (special reporting regime, dealer inventory).", example: "2" },
      { name: "hits", type: "number", description: "Reports kept; the length of signals.", example: "18" },
      { name: "rules", type: "object", description: "The filters, as applied: excluded and kept, each rule in words.", example: '{"kept":{"new_5pct":…},…}' },
      { name: "signals[].reasons", type: "string[]", description: "Which rules it matched: new_5pct, purpose_flag, big_increase, crossed_10pct.", example: '["new_5pct","purpose_flag"]' },
      { name: "signals[].ratio_pct", type: "number | null", description: "Holding ratio now, in percent.", example: "21.12" },
      { name: "signals[].holders", type: "array", description: "Each holder: name, name_en, role, ratio_pct, shares_held, purpose and important_proposal as written.", example: '[{"role":"filer","ratio_pct":21.12,…}]' },
      { name: "left_out", type: "array", description: "Reports excluded or unreadable, with the reason, to check against the PDF.", example: '[{"doc_id":"S100ZLBP","excluded":"special_exemption",…}]' },
    ],
    notes: ["The unpaid 402 already carries the day's counts (total, excluded, hits) under free."],
  },
  {
    key: "filings",
    method: "GET",
    path: "/api/edinet/filings",
    description: EDINET_DESCRIPTIONS.filings,
    usdc: usdc(EDINET_PRICE_UNITS.filings),
    jpyc: EDINET_PRICE_JPYC.filings,
    when_empty: "200 with filings: [] on a day without documents: free",
    params: [DATE],
    curl: `curl -i "${BASE}/api/edinet/filings?date=2026-12-01"`,
    example_from: "2026-12-01",
    example: {
      date: "2026-12-01",
      total: 224,
      by_group: [
        { group: "extraordinary", name: "臨時報告書", count: 68 },
        { group: "buybacks", name: "自己株券買付状況報告書", count: 64 },
        { group: "large_holdings", name: "大量保有報告書", count: 57 },
        "…",
      ],
      by_type: [{ doc_type_code: "120", doc_type_name: "有価証券報告書", count: 3 }, "…"],
      filings: [
        {
          code: "9009",
          company_name: "京成電鉄株式会社",
          company_name_en: null,
          edinet_code: "E04091",
          subject_company: { edinet_code: "E04707", code: "4661", name: "株式会社オリエンタルランド", name_en: "ORIENTAL LAND CO.,LTD." },
          doc_type_code: "350",
          doc_type_name: "大量保有報告書",
          group: "large_holdings",
          doc_description: "変更報告書",
          submit_datetime: "2026-12-01 16:56",
          doc_id: "S100ZJOG",
          parent_doc_id: null,
          pdf_api_url: "https://api.edinet-fsa.go.jp/api/v2/documents/S100ZJOG?type=2",
          csv_flag: true,
          detail_url: "/api/edinet/signals?date=2026-12-01",
        },
        "…",
      ],
    },
    also_returned: ["source", "edited", "processed_by", "pipeline", "names_en_source"],
    fields: [
      { name: "total", type: "number", description: "Documents filed that day (withdrawn and duplicates left out).", example: "224" },
      { name: "by_group", type: "array", description: "Counts by group: annual_semiannual, extraordinary, buybacks, tender_offers, large_holdings, securities_registration, internal_control, other.", example: '[{"group":"extraordinary","count":68},…]' },
      { name: "by_type", type: "array", description: "Counts by EDINET document type code.", example: '[{"doc_type_code":"120","count":3},…]' },
      { name: "filings[].code", type: "string | null", description: "The filer's securities code; null for a filer that is not listed.", example: "9009" },
      { name: "filings[].subject_company", type: "object | null", description: "On a large shareholding or tender offer document: the company it is about.", example: '{"code":"4661","name_en":"ORIENTAL LAND CO.,LTD.",…}' },
      { name: "filings[].group", type: "string", description: "One of the by_group groups.", example: "large_holdings" },
      { name: "filings[].detail_url", type: "string | null", description: "Where OSD sells the details of this document, when it does.", example: "/api/edinet/signals?date=2026-12-01" },
    ],
    notes: ["Document type names are EDINET's own (Japanese); group gives the English key."],
  },
];

/** The Errors table. Charged: never — x402 settles only after the response is ready, and only for a 2xx. */
export const ERRORS: { status: string; error: string; when: string; charged: string }[] = [
  { status: "400", error: "bad_code / bad_date", when: "The code is not 4 characters, or the date is not YYYY-MM-DD.", charged: "No" },
  { status: "402", error: "— (PAYMENT-REQUIRED header)", when: "No payment, or a payment that did not verify. The header says what to pay.", charged: "No" },
  { status: "404", error: "no_documents / no_annual_report / no_large_holding_reports / no_disclosure / no_business_day", when: "Nothing to deliver for that code or day.", charged: "No" },
  { status: "429", error: "JSON-RPC -32000 (MCP get_company_events)", when: "More than 30 get_company_events calls a minute from one client.", charged: "No (free tool)" },
  { status: "500", error: "internal_error", when: "A fault in this service while building the answer.", charged: "No" },
  { status: "502", error: "edinet_unavailable / report_pages_unavailable", when: "EDINET did not answer, or the report's pages could not be read.", charged: "No" },
  { status: "503", error: "payment_unavailable", when: "The payment service for that network is not available; retry after Retry-After.", charged: "No" },
];

export const MCP_URL = `${BASE}/api/mcp`;

/** The free MCP server's tools besides the two EDINET ones (app/api/mcp/route.ts). */
export const OTHER_MCP_TOOLS = ["stock_brief", "onchain_trending", "sunrise_listings", "selection_list", "large_holdings", "large_holding_signals", "neocloud_company", "neocloud_digest", "portfolio_get", "themes_list", "theme_get", "solana_stock_get"];

/** The first sentence (a full stop before a capital letter or a digit; "e.g. 7203" does not end one). Pure. */
export const firstSentence = (s: string) => s.split(/(?<=\.)(?<!e\.g\.)\s+(?=[A-Z0-9])/)[0];

export const PAYMENT_ROWS = (): { key: EdinetRouteKey; path: string; returns: string; usdc: string; jpyc: string | null; when_empty: string }[] =>
  ENDPOINTS.map((e) => ({ key: e.key, path: e.path, returns: firstSentence(e.description), usdc: e.usdc, jpyc: e.jpyc, when_empty: e.when_empty }));

/** Companies covered, from EDINET's code lists (cached a week): listed with a securities code, of which foreign; J-REITs. */
export async function edinetCoverage(): Promise<{ listed: number | null; foreign: number | null; reit: number | null; as_of: string | null }> {
  const { getCodeList } = await import("./edinet-codelist");
  const list = await getCodeList().catch(() => null);
  const entries = list?.entries ? [...list.entries.values()] : null;
  return {
    listed: entries ? entries.filter((e) => e.listed).length : null,
    foreign: entries ? entries.filter((e) => e.listed && e.foreign).length : null,
    reit: entries ? entries.filter((e) => e.reit).length : null,
    as_of: list?.asOf ?? null,
  };
}

/** How the lists are kept (lib/edinet.ts listRevalidateSeconds, lib/edinet-codelist.ts). */
export const UPDATES = [
  "Document lists are read from the EDINET API when a request needs them. The lists of the last 3 days (Japan time) are fetched again at most every 10 minutes, so a document filed today appears within about 10 minutes; older days' lists and each document are kept for a week.",
  "The company code lists (listed companies and J-REITs) are fetched again weekly.",
];

/** The company endpoint's PAYMENT-REQUIRED header for /api/edinet/company/7203, base64-decoded (extensions left out). Since 2026-12-09 `resource.url` is the URL requested; `extra.resource` keeps the route template. */
export const DECODED_402 = {
  "x402Version": 2,
  "error": "Payment required",
  "resource": {
    "url": "https://osd.x402jp.com/api/edinet/company/7203",
    "description": "… (the endpoint description, as in Pricing)",
    "mimeType": "application/json",
    "serviceName": "EDINET402 (Onchain Stock Data)"
  },
  "accepts": [
    {
      "scheme": "exact",
      "network": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
      "amount": "5000",
      "asset": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      "payTo": "4s8XQC2WzRfgH8Xiep7ybnCW11VKRCMwxQF6jknx3VPf",
      "maxTimeoutSeconds": 300,
      "extra": {
        "resource": "https://osd.x402jp.com/api/edinet/company/:code",
        "feePayer": "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww"
      }
    },
    {
      "scheme": "exact",
      "network": "eip155:137",
      "amount": "750000000000000000",
      "asset": "0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29",
      "payTo": "0xb04c275C85ddb34CdF1A6f48A4A749f969377a6e",
      "maxTimeoutSeconds": 300,
      "extra": {
        "name": "JPY Coin",
        "version": "1",
        "assetTransferMethod": "eip3009"
      }
    }
  ]
} as const;

/** Client libraries that pay an x402 402 (npm / PyPI). */
export const CLIENTS = [
  { name: "@x402/fetch", lang: "TypeScript", note: "wraps fetch: pays the 402 and sends the request again" },
  { name: "@x402/axios", lang: "TypeScript", note: "the same as an axios interceptor" },
  { name: "@x402/evm, @x402/svm", lang: "TypeScript", note: "the signers: EVM (JPYC on Polygon) and Solana (USDC)" },
  { name: "x402", lang: "Python", note: "client and server, from the x402 project" },
];

export const FETCH_EXAMPLE = `import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { ExactSvmScheme } from "@x402/svm/exact/client";
import { privateKeyToAccount } from "viem/accounts";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { base58 } from "@scure/base";

// A wallet holding JPYC on Polygon, or USDC on Solana (one is enough).
const evmSigner = privateKeyToAccount(process.env.EVM_PRIVATE_KEY as \`0x\${string}\`);
const svmSigner = await createKeyPairSignerFromBytes(base58.decode(process.env.SOLANA_PRIVATE_KEY!));

const client = new x402Client()
  .register("eip155:*", new ExactEvmScheme(evmSigner))
  .register("solana:*", new ExactSvmScheme(svmSigner));
const fetchWithPayment = wrapFetchWithPayment(fetch, client);

const res = await fetchWithPayment("${PUBLIC_BASE_URL}/api/edinet/company/7203");
console.log(res.status);                          // 200
console.log(res.headers.get("PAYMENT-RESPONSE")); // the settlement (transaction), base64 JSON
const body = await res.json();                    // { text, company, financials, ... }`;

/**
 * Purchases made to check that paying and receiving data works, shown on /edinet ("Payment verification").
 * Add one row per check. `tx` is the settlement on Polygon (JPYC to PAY_TO_POLYGON_JPYC); times are JST.
 */
export interface PaymentCheck { date: string; code: string; name: string; market: string; paid: string; via: string; tx: string | null; at_jst: string | null; also?: string }
export const PAYMENT_CHECKS: PaymentCheck[] = [
  { date: "2026-12-08", code: "7203", name: "Toyota Motor", market: "Prime", paid: "0.75 JPYC on Polygon", via: "AgentPay402 MCP", tx: "0x919d2de364163a06322bf49def759e6a7ce6b271300defaf1ca2afdf485659b2", at_jst: "04:40", also: "Also checked with 0.005 USDC on Solana." },
  { date: "2026-12-08", code: "2702", name: "McDonald's Holdings Japan", market: "Standard", paid: "0.75 JPYC on Polygon", via: "AgentPay402 MCP", tx: "0xc09fd1a649ef81ed43a75e4f52788cebeca919f9712d9c6b64186e9b473dbc2b", at_jst: "13:58" },
  { date: "2026-12-08", code: "215A", name: "Timee", market: "Growth", paid: "0.75 JPYC on Polygon", via: "AgentPay402 MCP", tx: "0x593bf880a71b831352153d49511e2aac566b044ae4db1d98f32454794b579945", at_jst: "14:34" },
  { date: "2026-12-08", code: "8951", name: "Nippon Building Fund", market: "J-REIT", paid: "0.75 JPYC on Polygon", via: "AgentPay402 MCP", tx: "0x6b60b372309357eaf6d624d1b61077a43b9d9d50fbe1c960983732f92d3b1796", at_jst: "14:35" },
];
