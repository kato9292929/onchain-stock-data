import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import {
  getPortfolioHistory,
  getJpPortfolioHistory,
} from "@/lib/data";
import { readExternalCatalysts } from "@/lib/external-catalysts";
import { getSignals } from "@/lib/signals";
import { buildScoreboard, ARTICLE_TITLES } from "@/lib/physical-ai-scoreboard";
import { PUBLIC_BASE_URL, BASE_SEPOLIA_NETWORK } from "@/lib/x402";
import { freeBody } from "@/lib/solana-stocks";
import { externalRow, getEarningsDates, nextEarningsOf } from "@/lib/company-record";
import { loadRecords } from "@/lib/solana-stocks-load";
import { getSolanaStocks } from "@/lib/solana-stocks";
import { findTheme, getThemes, themeFreeBody, themeFullBody, themesIndexBody } from "@/lib/themes";
import { freeMeta, newest, recordsUpdatedAt } from "@/lib/free-notice";
import { loadSolanaStocks } from "@/lib/solana-stocks-load";
import { companyFreeBody, digestFreeBody, findNeocloudCompany } from "@/lib/neocloud";
import { getStockBrief } from "@/lib/stock-brief";
import { sunriseListings } from "@/lib/sunrise";
import { fetchActivity, fetchTopTraded, rankActivity, ONCHAIN_SOURCE } from "@/lib/onchain-activity";
import { issuerShort } from "@/lib/solana-stocks-load";
import { filingIndexUrl, getSecRecord } from "@/lib/edgar";
import { selectionRows } from "@/lib/selection";
import { hitRateOf, tally } from "@/lib/hit-rate";
import { getDocumentsForDate, getLargeHoldings, LARGE_HOLDING_WINDOW_DAYS, SOURCE_LABEL } from "@/lib/edinet";
import { classifyDay, latestBusinessDay } from "@/lib/edinet-signals-day";
import { getCodeList } from "@/lib/edinet-codelist";
import { companyEvents, detailsPrice, detailsUrl, SOURCE_LINE } from "@/lib/edinet-events";
import { searchCompanies } from "@/lib/edinet-search";
import { allow, clientIp } from "@/lib/ip-limit";

/**
 * Remote MCP server for Onchain Stock Data.
 *
 * Exposes osd's already-published research as MCP tools so ChatGPT / Claude can
 * read it in plain language ("話しかけるだけ"). Every tool here is read-only and
 * serves data already committed to git — NO Anthropic model call happens on a
 * tool invocation, so this endpoint costs nothing to run.
 *
 * `signal_get` is the resource that has a paid twin: the same signals are
 * gated behind an x402 testnet endpoint for the "agent pays" demo. This MCP
 * tool returns the committed signal data (free read) and points at that paid
 * resource; the actual 402 → pay → retry is exercised by an x402-capable
 * client (AA) against the HTTP endpoint, not by a vanilla MCP client.
 *
 * Mounted as a single web-standard handler (mcp-handler v2) at /api/mcp.
 *
 * FREE / PAID line (kept in sync with the README):
 *   - FREE, unsigned MCP reads (every tool here): search_company, get_company_events (EDINET live, per-IP limited),
 *     neocloud_theme, neocloud_company,
 *     neocloud_digest, portfolio_get, catalysts_list, scoreboard_get, signal_get,
 *     solana_stock_get, themes_list, theme_get. Every tool is read-only (annotations:
 *     readOnlyHint:true, destructiveHint:false) and serves committed git data —
 *     no model call, so a tool invocation costs nothing to run.
 *   - PAID access lives on the HTTP per-call endpoints, NOT on this MCP surface:
 *       · per-company facts only (2026-12-07): /api/edinet/company|financials/{code}, /api/edinet/{code},
 *         /api/edinet/signals|filings, /api/neocloud/…?view=full, /api/solana-stocks/{ticker}?view=full.
 *         Selections, conditions, verdicts and themes are free, here and over HTTP.
 *       · /api/testnet/signal — the paid twin of signal_get (Base Sepolia
 *         testnet demo), priced separately (X402_TESTNET_SIGNAL_PRICE).
 *   - NO subscription / metered account billing exists anywhere (out of scope).
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Wrap a JSON-serializable value as an MCP text content result. */
function text(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

const say = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], ...(isError ? { isError: true } : {}) });
const nameOf = (r: { name_en: string | null; name_ja: string; name_romaji?: string }) =>
  r.name_en ? `${r.name_en} (${r.name_ja})` : `${r.name_ja}${r.name_romaji ? ` (${r.name_romaji})` : ""}`;
/** get_company_events reads EDINET live: limited per client IP (the other tools serve committed data). */
const EVENTS_PER_MINUTE = 30;

const handler = createMcpHandler(
  (server) => {
    // ── read-only: neocloud (free views; the paid twins are HTTP per-call) ─
    const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    // Tools that read SEC EDGAR / EDINET live (public, free, rate-limited in lib/edgar.ts).
    const LIVE = { ...RO, openWorldHint: true };
    const today = () => new Date().toISOString().slice(0, 10);

    // ── Japan: EDINET in English (free list of events; details are the paid /api/edinet/company/{code}) ──
    server.registerTool(
      "search_company",
      {
        title: "Find a Japanese company",
        description:
          "Find a company listed in Japan by its securities code (e.g. 7203), English name (e.g. Toyota) or Japanese name (e.g. トヨタ). Returns up to 10 matches with the 4-character code and the English name from EDINET's code list (or the Japanese name with its reading in romaji when EDINET has no English name). Use the code with get_company_events.",
        inputSchema: { query: z.string().min(1).max(100).describe("Securities code, English name or Japanese name") },
        annotations: { title: "Find a Japanese company", ...LIVE },
      },
      async ({ query }) => {
        const rows = searchCompanies(await getCodeList(), query);
        if (!rows.length) return say(`No listed company in EDINET's code list matches "${query}".`);
        return say([`Companies matching "${query}": ${rows.length}`, "", ...rows.map((r) => `- ${r.code}: ${nameOf(r)}`), "", "Source: EDINET code list (Financial Services Agency, Japan), PDL1.0."].join("\n"));
      },
    );
    server.registerTool(
      "get_company_events",
      {
        title: "Recent events in a Japanese company's filings",
        description:
          `What has happened to a company listed in Japan, from its EDINET filings over the last 365 days, in English, newest first, one line each: tender offers by or for it, large shareholding reports (5% rule), share buybacks and extraordinary reports. Each line ends with the filing's PDF link and the URL of the per-call endpoint with the details (tender-offer terms, holders and purposes, buyback progress, report contents, financials) (${detailsPrice()} USDC via x402). Read mechanically from the filings.`,
        inputSchema: { code: z.union([z.string(), z.number().int()]).describe("4-character securities code, e.g. 7203 or 130A (use search_company to find it)") },
        annotations: { title: "Recent events in a Japanese company's filings", ...LIVE },
      },
      async ({ code }) => {
        const c = String(code).normalize("NFKC").trim().toUpperCase();
        if (!/^\d{3}[0-9A-Z]$/.test(c)) return say(`"${code}" is not a securities code (4 characters, e.g. 7203). Try search_company.`, true);
        try {
          const r = await companyEvents(c);
          if (!r) return say(`No EDINET filer has the securities code ${c}. Try search_company.`, true);
          return say(r.text);
        } catch (e) {
          return say(`EDINET could not be read just now (${e instanceof Error ? e.message : String(e)}); nothing is wrong with the request — try again shortly. Details: ${detailsUrl(c)}\n\n${SOURCE_LINE}`, true);
        }
      },
    );

    // ── stocks: the company's own filings, every number with its document ──
    server.registerTool(
      "stock_brief",
      {
        title: "Stock brief before earnings",
        description:
          "One US stock: the last quarter as filed (revenue, operating income, net income, diluted EPS — each with year-over-year, the 10-Q / 10-K it came from and its URL), the next earnings date where a primary source states it, the latest SEC filings, and the dated conditions this site set on it with their verdicts and evidence URLs. Sources: SEC EDGAR XBRL and OSD's committed records. No model, no estimates. Not investment advice.",
        inputSchema: z.object({ ticker: z.string().describe("US ticker, e.g. NVDA, AAPL, BRK.B") }),
        annotations: { title: "Stock brief before earnings", ...LIVE },
      },
      async ({ ticker }) => {
        const [rec, file] = await Promise.all([loadRecords(), getSolanaStocks().catch(() => null)]);
        const want = ticker.toUpperCase();
        const tokens = (file?.tokens ?? []).filter((t) => t.ticker === want);
        // On-chain activity of its Solana tokens (market activity, not used for verdicts).
        const onchain = await fetchActivity(tokens.map((t) => t.solana_mint).slice(0, 100))
          .then((act) => ({
            source: ONCHAIN_SOURCE,
            tokens: tokens.map((t) => ({ issuer: issuerShort(t.issuer), symbol: t.symbol, mint: t.solana_mint, ...(act.get(t.solana_mint) ?? {}) })),
          }))
          .catch(() => null);
        try {
          return text({ ...(await getStockBrief(ticker, rec, today(), tokens[0]?.name)), onchain });
        } catch (e) {
          return text({ error: "sec_unavailable", message: e instanceof Error ? e.message : String(e), onchain });
        }
      },
    );
    server.registerTool(
      "stock_financials",
      {
        title: "Financials as filed (SEC XBRL)",
        description:
          "A US company's revenue, operating income, net income, diluted EPS, cash and shares outstanding over time, exactly as tagged in its 10-Q / 10-K (newest first). Each value carries the form, filed date and the filing URL. A metric the company does not tag is absent, never estimated.",
        inputSchema: z.object({
          ticker: z.string().describe("US ticker, e.g. NVDA"),
          metric: z
            .enum(["revenue", "operating_income", "net_income", "eps_diluted", "cash", "shares_outstanding"])
            .optional()
            .describe("one metric; all when omitted"),
          period: z.enum(["quarterly", "annual"]).default("quarterly"),
          limit: z.number().int().min(1).max(8).default(8),
        }),
        annotations: { title: "Financials as filed (SEC XBRL)", ...LIVE },
      },
      async ({ ticker, metric, period, limit }) => {
        let sec;
        try {
          sec = await getSecRecord(ticker);
        } catch (e) {
          return text({ error: "sec_unavailable", message: e instanceof Error ? e.message : String(e) });
        }
        if (!sec) return text({ error: "not an SEC filer", ticker: ticker.toUpperCase() });
        const keys = metric ? [metric] : Object.keys(sec.financials);
        const out: Record<string, unknown> = {};
        for (const k of keys) {
          const s = sec.financials[k];
          if (!s) continue;
          const series = s.instant.length && !s.quarterly.length && !s.annual.length ? s.instant : period === "annual" ? s.annual : s.quarterly;
          out[k] = {
            tag: s.tag,
            unit: s.unit,
            values: series.slice(0, limit).map((v) => ({ ...v, document: filingIndexUrl(sec.cik, v.accession) })),
          };
        }
        return text({ ticker: ticker.toUpperCase(), company: sec.company, cik: sec.cik, source: sec.source, period, financials: out });
      },
    );
    server.registerTool(
      "stock_filings",
      {
        title: "Latest SEC filings",
        description: "A US company's latest SEC filings (10-K, 10-Q, 8-K, proxy, ownership…), newest first, each with its document URL. Filter by form.",
        inputSchema: z.object({
          ticker: z.string().describe("US ticker, e.g. NVDA"),
          forms: z.array(z.string()).optional().describe('e.g. ["8-K"] or ["10-Q","10-K"]'),
          limit: z.number().int().min(1).max(20).default(10),
        }),
        annotations: { title: "Latest SEC filings", ...LIVE },
      },
      async ({ ticker, forms, limit }) => {
        let sec;
        try {
          sec = await getSecRecord(ticker);
        } catch (e) {
          return text({ error: "sec_unavailable", message: e instanceof Error ? e.message : String(e) });
        }
        if (!sec) return text({ error: "not an SEC filer", ticker: ticker.toUpperCase() });
        const want = forms?.map((f) => f.toUpperCase());
        const filings = sec.filings.filter((f) => !want || want.includes(f.form.toUpperCase())).slice(0, limit);
        return text({ ticker: ticker.toUpperCase(), company: sec.company, cik: sec.cik, filings });
      },
    );

    server.registerTool(
      "onchain_trending",
      {
        title: "Tokenized stocks trading now on Solana",
        description:
          "The tokenized stocks among Solana's top 100 tokens by 24h volume (Jupiter's public token API, refreshed every 15 minutes): per stock the 24h volume, trades, traders and holders summed over its issuers (xStocks, Ondo, Backpack Securities), the 24h change in holders, and new listings (first pool within 30 days). Also the total and each issuer's share. Market activity only.",
        inputSchema: z.object({
          limit: z.number().int().min(1).max(100).default(20),
          new_only: z.boolean().default(false).describe("only new listings"),
        }),
        annotations: { title: "Tokenized stocks trading now on Solana", ...LIVE },
      },
      async ({ limit, new_only }) => {
        try {
          const [file, act] = await Promise.all([getSolanaStocks(), fetchTopTraded()]);
          const r = rankActivity(file, act, new Date(), issuerShort);
          return text({ ...r, top: (new_only ? r.new_listings : r.top).slice(0, limit), new_listings: r.new_listings.map((x) => x.ticker) });
        } catch (e) {
          return text({ error: "onchain_unavailable", message: e instanceof Error ? e.message : String(e) });
        }
      },
    );

    server.registerTool(
      "sunrise_listings",
      {
        title: "Stocks listed on Solana via Sunrise",
        description:
          "The tokenized stocks listed on Solana via Sunrise (Wormhole Labs), issued by Backpack Securities, newest listing first: ticker, name, mint and Sunrise launch date (from Sunrise's own list, read weekly; each mint checked on-chain), with each one's 24h volume and holders (Jupiter's public token API — market activity, not used for verdicts).",
        inputSchema: z.object({ limit: z.number().int().min(1).max(100).default(20) }),
        annotations: { title: "Stocks listed on Solana via Sunrise", ...LIVE },
      },
      async ({ limit }) => {
        const file = await getSolanaStocks();
        const list = sunriseListings(file).slice(0, limit);
        const act = await fetchActivity(list.map((l) => l.mint)).catch(() => null);
        return text({
          source: "Sunrise listings: https://app.sunrise.xyz (weekly); activity: " + ONCHAIN_SOURCE,
          total: sunriseListings(file).length,
          listings: list.map((l) => {
            const a = act?.get(l.mint);
            return { ...l, volume_24h_usd: a?.volume_24h_usd ?? null, holders: a?.holders ?? null };
          }),
        });
      },
    );

    // ── Selection: the conditions and how each was judged ──────────────────
    server.registerTool(
      "selection_list",
      {
        title: "Selection: conditions and verdicts",
        description:
          "OSD's dated, numeric conditions on US and Japanese stocks and how each was judged against the company's own filing (HIT / PARTIAL / MISS / N/A, with the evidence URL), with last_updated. One stock × one earnings counts once. Filter by category, status or ticker; the hit rate is computed over what is returned (partial = 0.5; N/A stays in the denominator). The weekly selection is no longer run, so the newest conditions may be old. Not investment advice.",
        inputSchema: z.object({
          category: z.enum(["all", "weekly", "us-stocks", "neocloud", "physical-ai", "jp-sectors"]).default("all"),
          status: z.enum(["all", "judged", "pending"]).default("all"),
          ticker: z.string().optional(),
          limit: z.number().int().min(1).max(200).default(50),
        }),
        annotations: { title: "Selection: conditions and verdicts", ...RO },
      },
      async ({ category, status, ticker, limit }) => {
        const rec = await loadRecords();
        const tk = ticker?.toUpperCase();
        const rows = selectionRows(rec, today()).filter(
          (r) =>
            (category === "all" || r.group === category) &&
            (status === "all" || (status === "judged" ? r.status === "judged" : r.status !== "judged")) &&
            (!tk || r.ticker === tk),
        );
        const counts = tally(rows.filter((r) => r.status === "judged").map((r) => r.result));
        return text({
          count: rows.length,
          counts: { hit: counts.hit, partial: counts.partial, miss: counts.miss, na: counts.na },
          hit_rate: hitRateOf(counts),
          rows: rows.slice(0, limit).map(({ population, ...r }) => ({ ...r, source: population })),
        });
      },
    );
    server.registerTool(
      "earnings_upcoming",
      {
        title: "Conditions due in the next N days",
        description:
          "The open conditions whose deadline (usually the earnings date) falls in the next N days, nearest first. Not investment advice.",
        inputSchema: z.object({ days: z.number().int().min(1).max(90).default(14) }),
        annotations: { title: "Conditions due in the next N days", ...RO },
      },
      async ({ days }) => {
        const rec = await loadRecords();
        const from = today();
        const to = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
        const rows = selectionRows(rec, from)
          .filter((r) => r.status === "active" && r.target_date >= from && r.target_date <= to)
          .sort((a, b) => a.target_date.localeCompare(b.target_date));
        return text({ from, to, count: rows.length, rows: rows.map(({ population, ...r }) => ({ ...r, source: population })) });
      },
    );

    // ── Japan: large-holding reports (EDINET) ─────────────────────────────
    server.registerTool(
      "large_holdings",
      {
        title: "Japan large-holding reports (EDINET)",
        description:
          "Every 大量保有報告書 (initial, 5% crossed) and 変更報告書 (change) filed on a Japanese company's shares in the window, newest first: holder, report type, submission time and document id (source: EDINET, PDL1.0). The newest five also carry `holding`, read from each report's XBRL: holding ratio %, the previous ratio and the change in points, shares held, purpose of holding and each joint holder's share; `latest` summarises the newest one.",
        inputSchema: z.object({
          code: z.string().describe("TSE code, e.g. 6871 or 285A"),
          days: z.number().int().min(1).max(400).default(LARGE_HOLDING_WINDOW_DAYS),
        }),
        annotations: { title: "Japan large-holding reports (EDINET)", ...LIVE },
      },
      async ({ code, days }) => {
        try {
          const lh = await getLargeHoldings(code.toUpperCase(), days);
          return text({ source: SOURCE_LABEL, code: code.toUpperCase(), window_days: days, ...lh });
        } catch (e) {
          return text({ error: "edinet_unavailable", message: e instanceof Error ? e.message : String(e) });
        }
      },
    );

    server.registerTool(
      "large_holding_signals",
      {
        title: "Japan large-holding signals of a day (EDINET), counts",
        description:
          "For one day's 大量保有報告書 / 変更報告書 on EDINET (source: EDINET, PDL1.0): the day's total, how many are special-regime (特例報告) or dealer-inventory filings, and how many match the published filters (newly over 5%, a purpose naming going-private, a tender offer, governance, corporate value, important proposals, a capital alliance or management participation (not a founder's stable holding), an important proposal filled in, up 2 points or more, or crossing 10%). Counts only; the matching filings themselves are the per-call endpoint GET /api/edinet/signals?date=YYYY-MM-DD.",
        inputSchema: z.object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD; omit for the latest business day"),
        }),
        annotations: { title: "Japan large-holding signals (EDINET)", ...LIVE },
      },
      async ({ date }) => {
        try {
          const d = date ?? (await latestBusinessDay());
          if (!d) return text({ error: "no_business_day", source: SOURCE_LABEL });
          const day = await classifyDay(d, await getDocumentsForDate(d));
          const hits = day.filings.filter((f) => f.reasons.length).length;
          return text({ source: SOURCE_LABEL, date: d, total: day.total, excluded: day.excluded, unreadable: day.unreadable, hits, buy: `/api/edinet/signals?date=${d}` });
        } catch (e) {
          return text({ error: "edinet_unavailable", message: e instanceof Error ? e.message : String(e) });
        }
      },
    );

    server.registerTool(
      "neocloud_theme",
      {
        title: "Get the neocloud theme (US / JP)",
        description:
          "The neocloud theme: US 18 or JP 5 companies with next earnings (primary source only), each company's latest contracted and energized MW with the document URL, and the theme total, with last_updated. For every member's conditions and verdicts use theme_get with neocloud-us / neocloud-jp.",
        inputSchema: z.object({ market: z.enum(["us", "jp"]).default("us") }),
        annotations: { title: "Get the neocloud theme (US / JP)", ...RO },
      },
      async ({ market }) => {
        const [themes, rec, solana] = await Promise.all([getThemes(), loadRecords(), getSolanaStocks().catch(() => null)]);
        const t = findTheme(themes, market === "jp" ? "neocloud-jp" : "neocloud-us");
        if (!t) return text({ error: "theme not found" });
        return text({ ...freeMeta(recordsUpdatedAt(rec)), ...themeFreeBody(t, rec, solana, new Date().toISOString().slice(0, 10)) });
      },
    );
    server.registerTool(
      "neocloud_company",
      {
        title: "Get one neocloud company's latest numbers",
        description:
          "One neocloud company (e.g. CRWV, NBIS, IREN, 3778): the latest disclosed number per item — contracted and energized MW, backlog / RPO, revenue and capex guidance, financing, key contracts — each with its filing URL and date; null where nothing is disclosed. The series over time is the per-call endpoint GET /api/neocloud/{ticker}?view=full.",
        inputSchema: z.object({ ticker: z.string().describe("Ticker or code, e.g. CRWV, 3778, LAMBDA") }),
        annotations: { title: "Get one neocloud company's latest numbers", ...RO },
      },
      async ({ ticker }) => {
        const rec = await loadRecords();
        const company = findNeocloudCompany(rec.themes, ticker);
        if (!company) return text({ error: "not a neocloud company", ticker: ticker.toUpperCase() });
        return text(
          companyFreeBody(
            { company, rec, metrics: rec.neocloud, filings: rec.neocloudFilings, today: new Date().toISOString().slice(0, 10) },
            PUBLIC_BASE_URL,
          ),
        );
      },
    );
    server.registerTool(
      "neocloud_digest",
      {
        title: "Neocloud disclosures of the last 7 days",
        description:
          "The neocloud companies with a filing (SEC EDGAR / TDnet) or a newly recorded number in the last 7 days. The filings with summaries and how each number moved are the per-call endpoint GET /api/neocloud/digest?view=full.",
        inputSchema: z.object({}),
        annotations: { title: "Neocloud disclosures of the last 7 days", ...RO },
      },
      async () => {
        const rec = await loadRecords();
        return text(
          digestFreeBody(
            {
              themes: rec.themes,
              metrics: rec.neocloud,
              filings: rec.neocloudFilings,
              signals: rec.signals,
              today: new Date().toISOString().slice(0, 10),
            },
            PUBLIC_BASE_URL,
          ),
        );
      },
    );

    // ── read-only: US / JP portfolio ────────────────────────────────────
    server.registerTool(
      "portfolio_get",
      {
        title: "Get the last weekly selection (US/JP)",
        description:
          "The weekly selection as last made, US or JP book: weights, thesis and condition target dates per holding, with selected_on (the week it was made) and last_updated. The selection is no longer run every week, so it may be old. Not investment advice.",
        inputSchema: z.object({ market: z.enum(["us", "jp"]).default("us") }),
        // FREE, read-only. Serves committed research; no external calls, no writes.
        annotations: {
          title: "Get the last weekly selection (US/JP)",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async ({ market }) => {
        const file =
          market === "jp"
            ? await getJpPortfolioHistory().catch(() => null)
            : await getPortfolioHistory().catch(() => null);
        const earnings = await getEarningsDates();
        const today = new Date().toISOString().slice(0, 10);
        const cur = file?.current ?? null;
        if (!cur) return text({ market, error: "no selection on record" });
        return text({
          market,
          selected_on: cur.week_of,
          ...freeMeta(newest(file?.updated_at, cur.generated_at)),
          week_of: cur.week_of,
          generated_at: cur.generated_at,
          model: cur.model,
          horizon: cur.horizon,
          rationale: cur.rationale,
          holdings: cur.holdings.map((h) => ({
            ticker: h.ticker,
            company_name: h.company_name,
            weight: h.weight,
            thesis: h.thesis,
            target_date: h.target_date ?? null,
            next_earnings: nextEarningsOf(h.ticker, { earnings }, today),
          })),
        });
      },
    );

    // ── read-only: dated catalysts ──────────────────────────────────────
    server.registerTool(
      "catalysts_list",
      {
        title: "List dated catalysts",
        description:
          "Dated numeric conditions (catalysts) sorted by target_date (ascending), with their verdicts. Filter by date range, ticker, or theme (series). Not investment advice.",
        annotations: {
          title: "List dated catalysts",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        inputSchema: z.object({
          from: z
            .string()
            .optional()
            .describe("YYYY-MM-DD lower bound on target_date"),
          to: z
            .string()
            .optional()
            .describe("YYYY-MM-DD upper bound on target_date"),
          ticker: z.string().optional(),
          theme: z.string().optional().describe("series label, e.g. physical-ai"),
          limit: z.number().int().min(1).max(100).default(20),
        }),
      },
      async ({ from, to, ticker, theme, limit }) => {
        const all = await readExternalCatalysts().catch(() => []);
        const tk = ticker?.toUpperCase();
        const rows = all
          .filter((c) => (tk ? c.ticker?.toUpperCase() === tk : true))
          .filter((c) => (theme ? c.series === theme : true))
          .filter((c) => (from ? c.target_date >= from : true))
          .filter((c) => (to ? c.target_date <= to : true))
          .sort((a, b) => (a.target_date < b.target_date ? -1 : 1))
          .slice(0, limit)
          .map((c) => {
            const r = externalRow(c);
            return {
              id: r.id,
              ticker: r.ticker,
              company: r.company,
              market: c.market ?? "US",
              question: r.question,
              target_date: r.target_date,
              result: r.result,
              judged_at: r.judged_at,
              evidence_url: r.evidence_url,
              series: c.series ?? null,
              series_article: c.series_article ?? null,
            };
          });
        return text({ count: rows.length, catalysts: rows });
      },
    );

    // ── read-only: free scoreboard (auto-graded predictions) ────────────
    server.registerTool(
      "scoreboard_get",
      {
        title: "Get Physical-AI scoreboard",
        description:
          "Hit / partial / miss tally of the Physical-AI dated conditions, overall and per article. Not investment advice.",
        inputSchema: z.object({}),
        annotations: {
          title: "Get Physical-AI scoreboard",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async () => {
        const all = await readExternalCatalysts().catch(() => []);
        const asOf = new Date().toISOString().slice(0, 10);
        const board = buildScoreboard(all, asOf);
        return text({
          as_of: asOf,
          overall: board.overall,
          articles: board.articles.map((a) => ({
            article: a.article,
            title: ARTICLE_TITLES[a.article] ?? a.title,
            hit_rate: a.hit_rate,
            judged: a.judged,
            total: a.total,
          })),
        });
      },
    );

    // ── read-only: themes (free views) ──────────────────────────────────
    server.registerTool(
      "themes_list",
      {
        title: "List themes",
        description:
          "Every theme this site tracks (neocloud US/JP, physical AI US/JP, weekly selections, sector themes): id, member count, members with an event in the next 14 days. Field reference: /docs.",
        inputSchema: z.object({}),
        annotations: { title: "List themes", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async () => {
        const [themes, rec] = await Promise.all([getThemes(), loadRecords()]);
        if (!themes) return text({ error: "themes unavailable" });
        return text(themesIndexBody(themes, rec, new Date().toISOString().slice(0, 10)));
      },
    );
    server.registerTool(
      "theme_get",
      {
        title: "Get a theme",
        description:
          "One theme: members with ticker, company, next earnings (primary source only), each member's dated conditions with their verdicts and evidence URLs, and the Solana token mints, with last_updated. Not investment advice.",
        inputSchema: z.object({ theme: z.string().describe("Theme id, e.g. neocloud-us") }),
        annotations: { title: "Get a theme", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async ({ theme }) => {
        const [themes, rec, solana] = await Promise.all([getThemes(), loadRecords(), getSolanaStocks().catch(() => null)]);
        const t = findTheme(themes, theme);
        if (!t) return text({ error: "theme not found", theme });
        return text({ ...freeMeta(recordsUpdatedAt(rec)), ...themeFullBody(t, rec, solana, new Date().toISOString().slice(0, 10)) });
      },
    );

    // ── read-only: tokenized stocks on Solana (free view) ───────────────
    server.registerTool(
      "solana_stock_get",
      {
        title: "Get a tokenized stock on Solana",
        description:
          "One tokenized stock on Solana (xStocks / Ondo Global Markets / Backpack Securities): tokens and mints, the next earnings date (primary source only; status confirmed / not_announced / unverified), condition counts and the latest verdict, with last_updated. The company's SEC filings and XBRL financials are the per-call endpoint GET /api/solana-stocks/{ticker}?view=full. Field reference: /docs. Not investment advice.",
        annotations: {
          title: "Get a tokenized stock on Solana",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        inputSchema: z.object({
          ticker: z.string().describe("Underlying ticker, e.g. NVDA"),
        }),
      },
      async ({ ticker }) => {
        const { file, rec, today } = await loadSolanaStocks();
        const body = freeBody(ticker, file, rec, today);
        return text(body ? { ...freeMeta(file.updated_at ?? null), ...body } : { error: "ticker not found", ticker: ticker.toUpperCase() });
      },
    );

    // ── paid twin: pre-generated signals (free read here) ───────────────
    server.registerTool(
      "signal_get",
      {
        title: "Get pre-generated signals",
        description:
          "Pre-generated signals for a ticker or theme, as committed (read-only). A paid testnet twin of this resource exists for x402 demos (see `payment`). Not investment advice.",
        // Read here is FREE; the paid gate is the HTTP twin /api/testnet/signal.
        annotations: {
          title: "Get pre-generated signals",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        inputSchema: z.object({
          ticker: z.string().optional(),
          theme: z
            .string()
            .optional()
            .describe("scope label, e.g. AI-infra, JP-rates"),
        }),
      },
      async ({ ticker, theme }) => {
        const file = await getSignals().catch(() => null);
        const tk = ticker?.toUpperCase();
        const matched = (file?.signals ?? []).filter((s) => {
          if (tk)
            return (
              s.scope?.toUpperCase() === tk ||
              (s.tickers ?? []).some((t) => t.toUpperCase() === tk)
            );
          if (theme) return s.scope === theme;
          return true;
        });
        return text({
          count: matched.length,
          signals: matched.map((s) => ({
            id: s.id,
            claim: s.claim,
            basis: s.basis,
            direction: s.direction,
            scope: s.scope,
            tickers: s.tickers,
            observable: s.observable,
            threshold: s.threshold,
            target_date: s.target_date,
            source_tier: s.source_tier,
            verified: s.verified,
            status: s.status,
          })),
          payment: {
            network: BASE_SEPOLIA_NETWORK,
            resource: `${PUBLIC_BASE_URL}/api/testnet/signal`,
          },
        });
      },
    );
  },
  {
    serverInfo: { name: "onchain-stock-data", version: "0.2.0" },
  },
);

async function limited(req: Request) {
  if (req.method === "POST" && /"get_company_events"/.test(await req.clone().text()) && !allow(clientIp(req), EVENTS_PER_MINUTE))
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: `Rate limited: get_company_events up to ${EVENTS_PER_MINUTE} calls a minute per client. Try again in a minute.` } }, { status: 429, headers: { "retry-after": "60" } });
  return handler(req);
}

export { limited as GET, limited as POST, handler as DELETE };
