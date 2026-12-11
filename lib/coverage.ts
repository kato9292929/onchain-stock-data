/**
 * Coverage: how many names the site carries, where each count comes from, and what is free (MCP) and
 * what is paid (per call). One place for the numbers: /coverage and the front page read them from here.
 */
import { getCodeList } from "./edinet-codelist";
import { getThemes } from "./themes";
import { getPortfolioHistory, getJpPortfolioHistory } from "./data";
import { getSolanaStocks } from "./solana-stocks";

export interface CoverageRow {
  id: string;
  label: string;
  /** null when the source could not be read just now. */
  count: number | null;
  unit: string;
  /** The date the count was taken (the source's own date where it has one). */
  counted_on: string | null;
  source: { label: string; url: string | null };
  /** Free MCP tools (https://osd.x402jp.com/api/mcp). */
  free: string[];
  /** Paid per-call endpoints (x402). */
  paid: string[];
  note?: string;
}

const day = (t: string | null | undefined) => (t ? t.slice(0, 10) : null);

/** Distinct tickers on the Solana token list — the front page's count. */
export const solanaTickerCount = (tokens: { ticker: string }[]) => new Set(tokens.map((t) => t.ticker)).size;

export async function coverage(): Promise<CoverageRow[]> {
  const [file, codes, themes, us, jp] = await Promise.all([
    getSolanaStocks().catch(() => null),
    getCodeList().catch(() => null),
    getThemes().catch(() => null),
    getPortfolioHistory().catch(() => null),
    getJpPortfolioHistory().catch(() => null),
  ]);
  const entries = [...(codes?.entries?.values() ?? [])];
  const theme = (id: string) => themes?.themes.find((t) => t.id === id);
  const solanaFree = ["solana_stock_get", "onchain_trending"];
  const solanaPaid = ["/api/solana-stocks/{ticker}?view=full", "/api/solana-stocks/signals?date="];
  // Per issuer we count tokens, not stocks: one stock can be issued by several issuers, so the issuer rows add up to
  // more than the number of stocks (the first row).
  const tokens = file?.tokens ?? [];
  const tokensBy = (prefix: string) => (file ? tokens.filter((t) => t.issuer.startsWith(prefix)).length : null);
  const overlap = `A stock issued by more than one issuer has one token from each, so these rows add up to ${tokens.length.toLocaleString("en-US")} tokens across ${file ? solanaTickerCount(tokens).toLocaleString("en-US") : "—"} stocks.`;

  return [
    {
      id: "solana-all",
      label: "Tokenized stocks on Solana — all issuers",
      count: file ? solanaTickerCount(file.tokens) : null,
      unit: "stocks (each underlying stock counted once)",
      counted_on: day(file?.updated_at),
      source: { label: "The issuers' own token lists (rows below), each mint checked on-chain", url: null },
      free: solanaFree,
      paid: solanaPaid,
      note: `${tokens.length.toLocaleString("en-US")} tokens in all: a stock can be issued by more than one issuer.`,
    },
    {
      id: "xstocks",
      label: "Tokens on Solana — xStocks",
      count: tokensBy("xStocks"),
      unit: "tokens",
      counted_on: day(file?.updated_at),
      source: { label: "xStocks token list (issuer's own page), each mint checked on-chain", url: "https://xstocks.fi/us/products" },
      free: solanaFree,
      paid: solanaPaid,
    },
    {
      id: "ondo",
      label: "Tokens on Solana — Ondo Global Markets",
      count: tokensBy("Ondo"),
      unit: "tokens",
      counted_on: day(file?.updated_at),
      source: { label: "Ondo Global Markets token list (issuer's own page)", url: "https://docs.ondo.finance/addresses" },
      free: solanaFree,
      paid: solanaPaid,
    },
    {
      id: "backpack",
      label: "Tokens on Solana — Backpack Securities",
      count: tokensBy("Backpack"),
      unit: "tokens",
      counted_on: day(file?.updated_at),
      source: { label: "Backpack Securities asset list, each mint checked on-chain", url: "https://api.backpack.exchange/api/v1/assets" },
      free: solanaFree,
      paid: solanaPaid,
      note: overlap,
    },
    {
      id: "sunrise",
      label: "Listed via Sunrise (issued by Backpack Securities)",
      count: file ? tokens.filter((t) => t.sunrise_listed_at).length : null,
      unit: "tokens",
      counted_on: day(file?.updated_at),
      source: { label: "Sunrise (Wormhole Labs) listing list, read weekly", url: "https://app.sunrise.xyz" },
      free: ["sunrise_listings", "solana_stock_get"],
      paid: solanaPaid,
      note: "Included in the Backpack Securities tokens.",
    },
    {
      id: "edinet-listed",
      label: "Japan — listed companies (EDINET)",
      count: codes ? entries.filter((e) => e.listed).length : null,
      unit: "companies",
      counted_on: codes?.asOf ?? null,
      source: { label: "EDINET code list (EdinetcodeDlInfo): listing status listed, with a securities code", url: "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/codelist/Edinetcode.zip" },
      free: ["search_company", "get_company_events", "large_holding_signals"],
      paid: ["/api/edinet/company/{code}", "/api/edinet/financials/{code}", "/api/edinet/{code}", "/api/edinet/signals?date=", "/api/edinet/filings?date="],
    },
    {
      id: "edinet-reit",
      label: "Japan — J-REITs (EDINET)",
      count: codes ? entries.filter((e) => e.reit).length : null,
      unit: "REITs",
      counted_on: codes?.asOf ?? null,
      source: { label: "EDINET fund code list (FundcodeDlInfo): domestic investment securities with a securities code", url: "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/codelist/Fundcode.zip" },
      free: ["search_company", "get_company_events"],
      paid: ["/api/edinet/company/{code}", "/api/edinet/{code}"],
    },
    {
      id: "neocloud-us",
      label: "Neocloud — US",
      count: theme("neocloud-us")?.members?.length ?? null,
      unit: "companies",
      counted_on: day(themes?.updated_at),
      source: { label: "The neocloud articles' company list (data/themes.json)", url: null },
      free: ["theme_get", "neocloud_company", "neocloud_digest"],
      paid: ["/api/neocloud/{ticker}?view=full", "/api/neocloud/digest?view=full"],
    },
    {
      id: "neocloud-jp",
      label: "Neocloud — Japan",
      count: theme("neocloud-jp")?.members?.length ?? null,
      unit: "companies",
      counted_on: day(themes?.updated_at),
      source: { label: "The neocloud articles' company list (data/themes.json)", url: null },
      free: ["theme_get", "neocloud_company", "neocloud_digest"],
      paid: ["/api/neocloud/{ticker}?view=full", "/api/neocloud/digest?view=full"],
    },
    {
      id: "selection-us",
      label: "Selection — US (weekly selection, no longer run)",
      count: us?.current?.holdings.length ?? null,
      unit: "stocks in the last selection",
      counted_on: us?.current?.week_of ?? null,
      source: { label: "The last weekly selection (data/portfolio-history.json)", url: null },
      free: ["portfolio_get", "selection_list"],
      paid: [],
      note: "The weekly selection is no longer run; the count is the last selection's. Not investment advice.",
    },
    {
      id: "selection-jp",
      label: "Selection — Japan (weekly selection, no longer run)",
      count: jp?.current?.holdings.length ?? null,
      unit: "stocks in the last selection",
      counted_on: jp?.current?.week_of ?? null,
      source: { label: "The last weekly selection (data/jp-portfolio-history.json)", url: null },
      free: ["portfolio_get", "selection_list"],
      paid: [],
      note: "The weekly selection is no longer run; the count is the last selection's. Not investment advice.",
    },
  ];
}
