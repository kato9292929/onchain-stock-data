import { EDINET_DESCRIPTIONS, EDINET_DISCOVERY } from "@/lib/edinet-discovery";
import { withSolanaUsdcAndJpycPaywall, corsPreflight } from "@/lib/x402-route";
import { EDINET_PRICE_JPYC, EDINET_PRICE_UNITS } from "@/lib/x402";
import { textGet, textHandler } from "@/lib/edinet-text-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * FREE without ?section: the latest annual securities report's three items (issues, risks, mdna), their length and
 * whether their English is kept. PAID (x402) with ?section=: that item paragraph by paragraph, Japanese with English —
 * 0.005 USDC on Solana (PayAI), Base or Polygon, or 0.75 JPYC on Polygon (CDP); 11 sats over Lightning (L402) once
 * the item's English is kept. No model call before payment (lib/edinet-text-route.ts).
 */
const paid = withSolanaUsdcAndJpycPaywall(textHandler(), {
  l402: "text",
  units: EDINET_PRICE_UNITS.text,
  jpyc: EDINET_PRICE_JPYC.text,
  description: EDINET_DESCRIPTIONS.text,
  extensions: EDINET_DISCOVERY.text(),
  resourcePath: "/api/edinet/text/:code",
});

export const GET = textGet(paid);

export const OPTIONS = corsPreflight;
