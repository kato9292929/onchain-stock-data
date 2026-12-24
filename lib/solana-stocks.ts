import { promises as fs } from "node:fs";
import path from "node:path";
import {
  conditionsFor,
  financialsOf,
  freeRow,
  latestVerdict,
  nextEarningsOf,
  resultCounts,
  type ConditionRow,
  type NextEarnings,
  type Records,
} from "@/lib/company-record";

/**
 * Tokenized stocks on Solana (xStocks, Ondo Global Markets), joined to what
 * this site already records about the underlying company: the dated
 * conditions, their verdicts, and the next dated deadline.
 *
 * The token list is data/solana-stocks.json (scripts/refresh-solana-stocks.mjs,
 * weekly, issuers' own pages). The next earnings date is
 * data/earnings-dates.json (primary sources only), financials are
 * data/financials.json (SEC / TDnet XBRL), and the conditions come from the
 * files the scorecards use — nothing here fetches, prices or calls a model.
 */

export interface SolanaToken {
  ticker: string;
  symbol: string;
  name: string;
  issuer: string;
  asset_type: string | null;
  solana_mint: string;
  source_url: string;
  fetched_at: string;
  /** Set when Sunrise (Wormhole Labs) lists this mint on Solana: its Sunrise launch date. */
  sunrise_listed_at?: string;
}

export interface SolanaStocksFile {
  source: string;
  note: string;
  updated_at: string;
  sources: Record<
    string,
    { issuer: string; url: string | null; fetched_at: string | null; ok: boolean; count: number; last_error?: string }
  >;
  tokens: SolanaToken[];
  /** The Sunrise listings read this week (app.sunrise.xyz). */
  sunrise?: { url: string; ok: boolean; fetched_at?: string; listed?: number; stocks_marked?: number; last_error?: string };
}

export async function getSolanaStocks(): Promise<SolanaStocksFile> {
  const raw = await fs.readFile(
    path.join(process.cwd(), "data", "solana-stocks.json"),
    "utf8",
  );
  return JSON.parse(raw) as SolanaStocksFile;
}

export {
  conditionsFor,
  latestVerdict,
  signalsFor,
  type ConditionRow,
  type ConditionRowFull,
  type NextEarnings,
  type Records,
} from "@/lib/company-record";

export interface TickerSummary {
  ticker: string;
  name: string;
  tokens: Array<Pick<SolanaToken, "issuer" | "symbol" | "solana_mint" | "asset_type" | "source_url" | "fetched_at" | "sunrise_listed_at">>;
  next_earnings: NextEarnings;
  conditions: number;
  latest_verdict: ConditionRow | null;
}

/** One row per underlying ticker, for the page and the free response. */
export function summarize(file: SolanaStocksFile, rec: Records, today: string): TickerSummary[] {
  const byTicker = new Map<string, SolanaToken[]>();
  for (const t of file.tokens) {
    const list = byTicker.get(t.ticker) ?? [];
    list.push(t);
    byTicker.set(t.ticker, list);
  }
  const out: TickerSummary[] = [];
  for (const [ticker, tokens] of byTicker) {
    const rows = conditionsFor(ticker, rec);
    out.push({
      ticker,
      name: tokens[0].name,
      tokens: tokens.map(({ issuer, symbol, solana_mint, asset_type, source_url, fetched_at, sunrise_listed_at }) => ({
        issuer,
        symbol,
        solana_mint,
        asset_type,
        source_url,
        fetched_at,
        ...(sunrise_listed_at ? { sunrise_listed_at } : {}),
      })),
      next_earnings: nextEarningsOf(ticker, rec, today),
      conditions: rows.length,
      latest_verdict: latestVerdict(rows),
    });
  }
  return out;
}

// ── /api/solana-stocks/{ticker} ───────────────────────────────────────────
// The response bodies and the who-pays decision live here, not in the route,
// so they can be tested without importing the x402 wrapper (which builds a
// paywall at module scope).

/** Shown in the 402 challenge and in /.well-known/x402.json. Field meanings: /docs. */
export const PAID_DESCRIPTION =
  "US company behind a Solana stock token (xStocks / Ondo / Backpack), looked up by ticker, token symbol or mint: " +
  "its tender offers from SC TO / 14D-9 (price, period and extensions, board position, result), Schedule 13D/13G " +
  "holders from the XML (percent, shares, change, 13D purpose), 8-K items with acceptance time, and XBRL financials. " +
  "From the SEC filings (primary source), no model. Not charged if not found or none filed. 0.005 USDC on Solana/Base/Polygon or 0.75 JPYC. " +
  "Request with ?view=full";

export type SolanaStockAccess = "not-found" | "free-only" | "paid";

export function classifySolanaStockAccess(
  ticker: string,
  file: SolanaStocksFile,
  rec: Records,
): SolanaStockAccess {
  const want = ticker.toUpperCase();
  if (!file.tokens.some((t) => t.ticker === want)) return "not-found";
  return conditionsFor(want, rec).length > 0 ? "paid" : "free-only";
}

export function freeBody(
  ticker: string,
  file: SolanaStocksFile,
  rec: Records,
  today: string,
) {
  const want = ticker.toUpperCase();
  const tokens = file.tokens.filter((t) => t.ticker === want);
  if (tokens.length === 0) return null;
  const rows = conditionsFor(want, rec);
  return {
    ticker: want,
    name: tokens[0].name,
    tokens: tokens.map(({ issuer, symbol, solana_mint, asset_type, source_url, fetched_at, sunrise_listed_at }) => ({
      issuer,
      symbol,
      solana_mint,
      asset_type,
      source_url,
      fetched_at,
      ...(sunrise_listed_at ? { sunrise_listed_at } : {}),
    })),
    next_earnings: nextEarningsOf(want, rec, today),
    condition_count: rows.length,
    result_counts: resultCounts(rows),
    latest_verdict: latestVerdict(rows),
    token_list_updated_at: file.updated_at,
  };
}

/**
 * Paid view (an SEC filer): the facts only — tokens, next earnings, financials as filed. The conditions
 * this site set, their verdicts and signals are judgments, so they are not sold (2026-12-07); they stay in
 * the free view and the free MCP tools.
 */
export function fullBody(
  ticker: string,
  file: SolanaStocksFile,
  rec: Records,
  today: string,
) {
  const free = freeBody(ticker, file, rec, today);
  if (!free) return null;
  const { condition_count: _c, result_counts: _r, latest_verdict: _v, ...facts } = free;
  void _c; void _r; void _v;
  return { ...facts, financials: financialsOf(ticker, rec) };
}

/** Free rows for the page (question, date, result, evidence). */
export function freeConditions(ticker: string, rec: Records) {
  return conditionsFor(ticker, rec).map(freeRow);
}

// ── resolving a token to its company ─────────────────────────────────────────

export type MatchedBy = "solana_mint" | "token_symbol" | "ticker";

export interface Resolved {
  input: string;
  matched_by: MatchedBy;
  ticker: string;
  /** The token the input named (mint or symbol); null when looked up by the underlying ticker. */
  token: Pick<SolanaToken, "issuer" | "symbol" | "solana_mint"> | null;
}

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * A ticker, a token symbol (AAPLx, AAPLon, AAPL.US) or a Solana mint → the underlying company's ticker. Order: the
 * mint (exact), the symbol as written (case-sensitive: AMPx is a token of AMP, while AMPX is another ticker), the
 * ticker (any case), then a symbol in any case if exactly one token has it. Pure.
 */
export function resolveToken(input: string, file: SolanaStocksFile): Resolved | null {
  const raw = input.trim();
  if (!raw) return null;
  const tok = (t: SolanaToken) => ({ issuer: t.issuer, symbol: t.symbol, solana_mint: t.solana_mint });
  if (MINT.test(raw)) {
    const t = file.tokens.find((x) => x.solana_mint === raw);
    if (t) return { input: raw, matched_by: "solana_mint", ticker: t.ticker, token: tok(t) };
  }
  const bySymbol = file.tokens.find((x) => x.symbol === raw);
  if (bySymbol) return { input: raw, matched_by: "token_symbol", ticker: bySymbol.ticker, token: tok(bySymbol) };
  const up = raw.toUpperCase();
  if (file.tokens.some((x) => x.ticker === up)) return { input: raw, matched_by: "ticker", ticker: up, token: null };
  const ci = file.tokens.filter((x) => x.symbol.toUpperCase() === up);
  if (ci.length === 1) return { input: raw, matched_by: "token_symbol", ticker: ci[0].ticker, token: tok(ci[0]) };
  return null;
}
