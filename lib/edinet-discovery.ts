/**
 * How the EDINET per-call endpoints describe themselves to buyers and catalogs (the 402's resource.description,
 * the Bazaar discovery extension, /.well-known/x402.json): one English description per endpoint, at most 500
 * characters (CDP's limit on resource.description), whose first sentence says what it returns and what it is
 * looked up by. No other company's name, no claims of rank, nothing addressed to the agent.
 */
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";

export const SERVICE_NAME = "EDINET402 (Onchain Stock Data)";

/** CDP's limit on resource.description (also enforced at import for the JPYC route). */
export const DESCRIPTION_MAX = 500;

export const EDINET_DESCRIPTIONS = {
  company:
    "Japanese listed company filings by Tokyo Stock Exchange securities code (e.g. 7203, 215A), from EDINET (FSA Japan): tender offers by or for it, large shareholding reports, share buybacks by month, extraordinary reports, and 5-year financial statements from the annual securities report (not for J-REITs) with ROE, ROA, margins and growth. English text plus JSON, read from the filings without a model. 404 if nothing is found, not charged. 0.005 USDC on Solana/Base/Polygon or 0.75 JPYC.",
  text:
    "The text of one item of a Japanese listed company's latest annual securities report on EDINET (FSA Japan), by Tokyo Stock Exchange securities code (e.g. 7203) and section: issues (management policy, business environment, issues to address), risks (business risks) or mdna (management analysis). Each paragraph as written in Japanese with a machine translation into English; numbers checked against the original. No summary. 0.005 USDC on Solana/Base/Polygon or 0.75 JPYC.",
  financials:
    "5-year financial statements of a Japanese listed company by TSE securities code (e.g. 7203, 215A), from its latest annual securities report on EDINET (FSA Japan): revenue, operating income, net income, total assets, equity, cash flows, EPS, BPS, dividends and employees, with ROE, ROA, margins, payout ratio and growth. Same keys under J-GAAP, IFRS and US GAAP; each value checked against the filed report. 404 if no report in 400 days, not charged. 0.001 USDC on Solana/Base/Polygon or 0.15 JPYC.",
  large_holdings:
    "Large shareholding reports (5% rule) on a Japanese listed company by Tokyo Stock Exchange securities code (e.g. 7203, 215A), from EDINET (FSA Japan), last 180 days: holder, report type, filing date and document id for each, and for the newest five the holding ratio, previous ratio and change, shares held, purpose and each joint holder's share. 404 if none, not charged. 0.001 USDC on Solana/Base/Polygon or 0.15 JPYC.",
  signals:
    "Large shareholding reports on Japanese listed companies filed on one day (date=YYYY-MM-DD), from EDINET (FSA Japan), kept only when they may matter to a stock: newly over 5%, a purpose naming going private, a tender offer, governance or important proposals, up 2 points or more, or crossing 10%; routine institutional filings left out. Each with the ratio before and after, the reasons and the purpose. A day with none kept is free. 0.01 USDC on Solana/Base/Polygon or 1.5 JPYC.",
  filings:
    "Every document filed on EDINET (FSA Japan) on one day (date=YYYY-MM-DD), by kind: annual and semi-annual reports, extraordinary reports, share buyback reports, tender offers, large shareholding reports and others, each with the company's securities code and English name, document type, filing time, document id and PDF link. A day with no documents is free. 0.005 USDC on Solana/Base/Polygon or 0.75 JPYC.",
} as const;

/**
 * Catalog tags. Bazaar keeps printable-ASCII tags of at most 32 characters, five at most (@x402/extensions
 * sanitizeTags), so Japanese words cannot be tags there; they are listed as search keywords in /.well-known/x402.json.
 */
export const EDINET_TAGS = ["japan stocks", "edinet", "financial statements", "tender offer", "large shareholders"] as const;

export const EDINET_KEYWORDS = {
  en: ["financial statements", "annual report", "japan stocks", "edinet", "tender offer", "large shareholders", "buyback", "extraordinary report", "tokyo stock exchange"],
  ja: ["財務諸表", "決算", "有価証券報告書", "大量保有", "大株主", "TOB", "公開買付", "自社株買い", "臨時報告書", "EDINET", "日本株"],
} as const;

const CODE_SCHEMA = {
  properties: {
    code: { type: "string", pattern: "^[0-9][0-9A-Z]{3}$", description: "Tokyo Stock Exchange securities code, 4 characters (e.g. 7203, 215A)" },
  },
  required: ["code"],
};
const DATE_SCHEMA = {
  properties: { date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Filing date in Japan, YYYY-MM-DD" } },
  required: ["date"],
};
const SOURCE = { type: "object", description: "EDINET attribution (PDL1.0) and how the data was processed" };
const SOURCE_LABEL = { type: "string", description: "EDINET attribution (PDL1.0)" };

/**
 * A declaration as a GET endpoint with its route template. Done here rather than by registering @x402/extensions'
 * bazaarResourceServerExtension on the server: each OSD route wraps its own handler, so that hook sees the route as
 * "*" and would replace the template with ":var1" and drop the path parameters' example. Pure.
 */
export function asGet(ext: Record<string, unknown>, routeTemplate?: string): Record<string, unknown> {
  type Decl = { info: { input: Record<string, unknown> }; schema: { properties: { input: { properties: Record<string, unknown>; required?: string[] } } } };
  const d = (ext as { bazaar: Decl }).bazaar;
  const input = d.schema.properties.input;
  return {
    bazaar: {
      ...d,
      ...(routeTemplate ? { routeTemplate } : {}),
      info: { ...d.info, input: { ...d.info.input, method: "GET" } },
      schema: {
        ...d.schema,
        properties: {
          ...d.schema.properties,
          input: { ...input, properties: { ...input.properties, method: { type: "string", enum: ["GET"] } }, required: [...new Set([...(input.required ?? []), "method"])] },
        },
      },
    },
  };
}

/** The Bazaar discovery extension of each endpoint: its input and the shape of its output. */
export const EDINET_DISCOVERY = {
  company: () =>
    asGet(declareDiscoveryExtension({
      pathParams: { code: "7203" },
      pathParamsSchema: CODE_SCHEMA,
      output: {
        example: {
          text: "# TOYOTA MOTOR CORPORATION (7203) — from its filings on EDINET (Japan's FSA) …",
          company: { code: "7203", name_en: "TOYOTA MOTOR CORPORATION", name_ja: "トヨタ自動車株式会社" },
          source: { provider: "EDINET (Financial Services Agency, Japan)" },
        },
        schema: {
          properties: {
            text: { type: "string", description: "Everything below as English text" },
            company: { type: "object" },
            financials: { type: ["object", "null"], description: "5 fiscal years under common keys, with ratios" },
            buybacks: { type: ["object", "null"] },
            tender_offers: { type: ["object", "null"] },
            large_shareholders: { type: ["object", "null"] },
            extraordinary: { type: ["object", "null"] },
            source: SOURCE,
          },
          required: ["text", "company", "source"],
        },
      },
    }), "/api/edinet/company/:code"),
  financials: () =>
    asGet(declareDiscoveryExtension({
      pathParams: { code: "7203" },
      pathParamsSchema: CODE_SCHEMA,
      output: {
        example: {
          company: { code: "7203", name_en: "TOYOTA MOTOR CORPORATION" },
          periods: ["FY2022/3", "FY2023/3", "FY2024/3", "FY2025/3", "FY2026/3"],
          figures: { revenue: { unit: "JPY mn", values: { "FY2026/3": "50684952" } } },
          source: { provider: "EDINET (Financial Services Agency, Japan)" },
        },
        schema: {
          properties: {
            text: { type: "string", description: "The figures as English text" },
            company: { type: "object" },
            report: { type: "object" },
            periods: { type: "array", items: { type: "string" } },
            figures: { type: "object", description: "revenue, operating_income, net_income_parent, total_assets, equity, cash flows, eps, bps, dps, employees" },
            ratios: { type: "object", description: "roe, roa, operating_margin, equity_ratio, payout_ratio, growth, 3-year CAGR" },
            source: SOURCE,
          },
          required: ["company", "periods", "figures", "source"],
        },
      },
    }), "/api/edinet/financials/:code"),
  text: () =>
    asGet(declareDiscoveryExtension({
      pathParams: { code: "9887" },
      pathParamsSchema: CODE_SCHEMA,
      input: { section: "risks" },
      inputSchema: {
        properties: { section: { type: "string", enum: ["issues", "risks", "mdna"], description: "issues: management policy, business environment, issues to address; risks: business risks; mdna: management analysis" } },
        required: ["section"],
      },
      output: {
        example: {
          text: "# MATSUYA FOODS HOLDINGS CO.,LTD. (9887) — Business risks …",
          company: { code: "9887", name_en: "MATSUYA FOODS HOLDINGS CO.,LTD." },
          section: { section: "risks", label_en: "Business risks", label_ja: "事業等のリスク" },
          paragraphs: [{ ja: "…", en: "…", status: "translated" }],
          translated_ratio: 1,
          source: { provider: "EDINET (Financial Services Agency, Japan)" },
        },
        schema: {
          properties: {
            text: { type: "string", description: "The item in English, readable as is" },
            company: { type: "object" },
            report: { type: "object", description: "type, submitted, period_end" },
            section: { type: "object" },
            paragraphs: { type: "array", description: "{ ja, en, status }: status translated, or numbers_differ (en null, Japanese only)" },
            chars: { type: "integer" },
            translated_ratio: { type: "number" },
            source: SOURCE,
          },
          required: ["text", "company", "section", "paragraphs", "source"],
        },
      },
    }), "/api/edinet/text/:code"),
  large_holdings: () =>
    asGet(declareDiscoveryExtension({
      pathParams: { code: "7203" },
      pathParamsSchema: CODE_SCHEMA,
      output: {
        example: { code: "7203", count: 3, latest: { kind: "change", holder_name_en: "TOYOTA INDUSTRIES CORPORATION", ratio_pct: 1.59 }, filings: [], source: "出典：EDINET閲覧（提出）サイト、PDL1.0" },
        schema: {
          properties: { code: { type: "string" }, count: { type: "integer" }, latest: { type: "object" }, filings: { type: "array" }, source: SOURCE_LABEL },
          required: ["code", "filings", "source"],
        },
      },
    }), "/api/edinet/:code"),
  signals: () =>
    asGet(declareDiscoveryExtension({
      input: { date: "2026-12-04" },
      inputSchema: DATE_SCHEMA,
      output: {
        example: { date: "2026-12-04", total: 41, hits: 3, signals: [], source: "出典：EDINET閲覧（提出）サイト、PDL1.0" },
        schema: {
          properties: { date: { type: "string" }, total: { type: "integer" }, hits: { type: "integer" }, signals: { type: "array" }, source: SOURCE_LABEL },
          required: ["date", "signals", "source"],
        },
      },
    })),
  filings: () =>
    asGet(declareDiscoveryExtension({
      input: { date: "2026-12-04" },
      inputSchema: DATE_SCHEMA,
      output: {
        example: { date: "2026-12-04", total: 412, by_group: [{ group: "annual_semiannual", count: 12 }], filings: [], source: "出典：EDINET閲覧（提出）サイト、PDL1.0" },
        schema: {
          properties: { date: { type: "string" }, total: { type: "integer" }, by_group: { type: "array" }, filings: { type: "array" }, source: SOURCE_LABEL },
          required: ["date", "filings", "source"],
        },
      },
    })),
} as const;

const TICKER_SCHEMA = (example: string) => ({
  properties: { ticker: { type: "string", pattern: "^[A-Za-z0-9.]{1,12}$", description: `Ticker (e.g. ${example})` } },
  required: ["ticker"],
});
const VIEW_FULL = { view: "full" };
const VIEW_FULL_SCHEMA = { properties: { view: { type: "string", enum: ["full"], description: "full: the paid view" } }, required: ["view"] };

/** The Bazaar discovery extension of OSD's other paid routes (the ?view=full views), in the same form as EDINET's. */
export const OSD_DISCOVERY = {
  solana_stocks: () =>
    asGet(declareDiscoveryExtension({
      pathParams: { ticker: "AAPLx" },
      pathParamsSchema: {
        properties: {
          ticker: { type: "string", pattern: "^[A-Za-z0-9.\\-]{1,44}$", description: "The underlying ticker (AAPL), a token symbol (AAPLx, AAPLon, AAPL.US) or the token's Solana mint address" },
        },
        required: ["ticker"],
      },
      input: VIEW_FULL,
      inputSchema: VIEW_FULL_SCHEMA,
      output: {
        example: {
          resolved: { input: "AAPLx", matched_by: "token_symbol", ticker: "AAPL", cik: "0000320193", token: { symbol: "AAPLx" } },
          company: { name: "Apple Inc.", cik: "0000320193" },
          tender_offers: [],
          large_holdings: { since: "2024-12-18", filings: [] },
          current_reports: [{ form: "8-K", items: [{ item: "2.02", name: "Results of Operations and Financial Condition" }] }],
          financials: {},
        },
        schema: {
          properties: {
            resolved: { type: "object", description: "Which company the ticker, symbol or mint is: ticker, SEC CIK, the token" },
            tender_offers: { type: "array", description: "One card per offer: offeror, subject, price, period and extensions, the subject's position, result" },
            large_holdings: { type: "object", description: "Schedule 13D / 13G from XML: holders, percent, shares, change, 13D purpose" },
            current_reports: { type: "array", description: "8-K: items, acceptance and publication time, URL" },
            financials: { type: "object", description: "XBRL financials as filed" },
          },
          required: ["resolved", "tender_offers", "large_holdings", "current_reports"],
        },
      },
    }), "/api/solana-stocks/:ticker"),
  solana_stocks_signals: () =>
    asGet(declareDiscoveryExtension({
      input: { date: "2026-12-10" },
      inputSchema: { properties: { date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Date in New York (America/New_York), YYYY-MM-DD" } }, required: ["date"] },
      output: {
        example: {
          date: "2026-12-10",
          signals: [{ form: "8-K", published_at: "2026-12-10T16:20:01-05:00", market: { state: "after_close" }, next_regular_open: "2026-12-11T09:30:00-05:00", solana_tokens: [{ symbol: "COSTx" }], reasons: ["8-K item 2.02"] }],
        },
        schema: {
          properties: {
            date: { type: "string" },
            signals: { type: "array", description: "Filings published while the US market was closed, each with its Solana tokens, publication time and the next open" },
            rules: { type: "object" },
          },
          required: ["date", "signals"],
        },
      },
    })),
  neocloud_company: () =>
    asGet(declareDiscoveryExtension({
      pathParams: { ticker: "CRWV" },
      pathParamsSchema: TICKER_SCHEMA("CRWV"),
      input: VIEW_FULL,
      inputSchema: VIEW_FULL_SCHEMA,
      output: {
        example: { ticker: "CRWV", metrics: [], filings: [] },
        schema: {
          properties: { ticker: { type: "string" }, metrics: { type: "array", description: "Every disclosed number over time, with its filing" }, filings: { type: "array" } },
          required: ["ticker"],
        },
      },
    }), "/api/neocloud/:ticker"),
  neocloud_digest: () =>
    asGet(declareDiscoveryExtension({
      input: VIEW_FULL,
      inputSchema: VIEW_FULL_SCHEMA,
      output: {
        example: { days: 7, companies: [] },
        schema: {
          properties: { days: { type: "integer" }, companies: { type: "array", description: "Filings, summaries and new numbers beside the previous ones" } },
        },
      },
    })),
} as const;
