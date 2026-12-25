import { corsPreflight } from "@/lib/x402-route";
import { companyGet, companyHandler } from "@/lib/edinet-company-route";
import { withErc7710Paywall } from "@/lib/x402-erc7710";
import { EDINET_PRICE_UNITS } from "@/lib/x402";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402): the same answer as /api/edinet/company/:code at the same price, 0.005 USDC on Base, for smart
 * accounts that pay with an ERC-7710 delegation (MetaMask Smart Accounts Kit). A URL of its own because an x402
 * server settles a chain and scheme with one facilitator, and Base on the other URL is CDP's (lib/x402-erc7710.ts).
 */
const paid = withErc7710Paywall(companyHandler, {
  units: EDINET_PRICE_UNITS.company,
  description:
    "The same data as /api/edinet/company/{code}: a Japanese listed company's EDINET filings by Tokyo Stock Exchange securities code (e.g. 7203, 215A), in English text plus JSON. For smart accounts paying with an ERC-7710 delegation. 404 if nothing is found, not charged. 0.005 USDC on Base.",
  resourcePath: "/api/edinet/erc7710/company/:code",
});

export const GET = companyGet(paid);

export const OPTIONS = corsPreflight;
