import { EDINET_DESCRIPTIONS, EDINET_DISCOVERY } from "@/lib/edinet-discovery";
import { withSolanaUsdcAndJpycPaywall, corsPreflight } from "@/lib/x402-route";
import { EDINET_PRICE_JPYC, EDINET_PRICE_UNITS } from "@/lib/x402";
import { companyGet, companyHandler } from "@/lib/edinet-company-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402): 0.005 USDC on Solana (exact-svm, PayAI), Base or Polygon, or 0.75 JPYC on Polygon (exact EIP-3009; the EVM legs settled by CDP): everything OSD reads from one listed Japanese company's EDINET filings,
 * in one call and one English text — the latest annual report's figures (five years, common keys, ratios), share
 * buybacks, tender offers by or for it, and extraordinary reports (lib/edinet-company-digest.ts).
 */
const paid = withSolanaUsdcAndJpycPaywall(companyHandler, {
  l402: "company", // also sold over Lightning (L402) when lib/l402-prices sets a sats price
  units: EDINET_PRICE_UNITS.company,
  jpyc: EDINET_PRICE_JPYC.company,
  // At most 500 characters: CDP's verify (the JPYC leg) rejects a payload whose resource.description is longer.
  description: EDINET_DESCRIPTIONS.company,
  extensions: EDINET_DISCOVERY.company(),
  resourcePath: "/api/edinet/company/:code",
});

export const GET = companyGet(paid);

export const OPTIONS = corsPreflight;
