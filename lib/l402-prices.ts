// EDINET402's Lightning (L402) prices, in sats per call. The owner sets these; a route whose price is
// null is not offered over Lightning (its requests stay on x402, unchanged). The x402 prices (USDC on
// Solana, JPYC on Polygon) live in lib/x402.ts and are not affected by these.
//
// AgentPay402's Lightning limit is 150 sats per call: a price above it cannot be bought through it.
export type L402PriceKey = "company" | "financials" | "large_holdings" | "signals" | "filings";

export const L402_PRICES_SATS: Record<L402PriceKey, number | null> = {
  company: null,
  financials: null,
  large_holdings: null,
  signals: null,
  filings: null,
};

export function l402PriceSats(key: L402PriceKey, prices: Record<L402PriceKey, number | null> = L402_PRICES_SATS): number | null {
  const v = prices[key];
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
}
