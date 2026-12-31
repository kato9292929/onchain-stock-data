// Lightning (L402) prices of every paid route, in sats per call. The owner sets these; a route whose price is
// null is not offered over Lightning (its requests stay on x402, unchanged). The x402 prices (USDC on
// Solana, JPYC on Polygon) live in lib/x402.ts and are not affected by these.
//
// AgentPay402's Lightning limit is 150 sats per call: a price above it cannot be bought through it.
export type L402PriceKey =
  | "company"
  | "financials"
  | "large_holdings"
  | "signals"
  | "filings"
  | "us_stock"
  | "us_signals"
  | "neocloud"
  | "neocloud_digest"
  | "text";

// Set by the owner on 2026-12-14: the x402 USDC price at BTC ≈ $47,000.
export const L402_PRICES_SATS: Record<L402PriceKey, number | null> = {
  company: 11, // 0.005 USDC
  financials: 2, // 0.001 USDC
  large_holdings: 2, // 0.001 USDC
  signals: 21, // 0.01 USDC
  filings: 11, // 0.005 USDC
  // Added on 2026-12-25 (the owner's work order "every paid route on every chain"), by the same rule.
  us_stock: 11, // /api/solana-stocks/:ticker?view=full, 0.005 USDC
  us_signals: 21, // /api/solana-stocks/signals, 0.01 USDC
  neocloud: 2, // /api/neocloud/:ticker?view=full, 0.001 USDC
  neocloud_digest: 2, // /api/neocloud/digest?view=full, 0.001 USDC
  // Added on 2026-12-28 (the owner's work order EDINET402 annual-report text): company's price.
  text: 11, // /api/edinet/text/:code?section=, 0.005 USDC
};

export function l402PriceSats(key: L402PriceKey, prices: Record<L402PriceKey, number | null> = L402_PRICES_SATS): number | null {
  const v = prices[key];
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
}
