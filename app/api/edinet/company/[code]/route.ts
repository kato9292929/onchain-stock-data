import { NextRequest, NextResponse, after } from "next/server";
import { withSolanaUsdcAndJpycPaywall, withPublicCors, corsPreflight } from "@/lib/x402-route";
import { EDINET_PRICE_JPYC, EDINET_PRICE_UNITS } from "@/lib/x402";
import { SOURCE_LABEL } from "@/lib/edinet";
import { companyDigest, DigestUnavailable } from "@/lib/edinet-company-digest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402): 0.005 USDC on Solana (exact-svm), or 0.75 JPYC on Polygon (exact EIP-3009, settled by CDP): everything OSD reads from one listed Japanese company's EDINET filings,
 * in one call and one English text — the latest annual report's figures (five years, common keys, ratios), share
 * buybacks, tender offers by or for it, and extraordinary reports (lib/edinet-company-digest.ts).
 */
const TSE_CODE = /^[0-9][0-9A-Z]{3}$/;
const codeOf = (req: NextRequest) => decodeURIComponent(new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "").trim().toUpperCase();

/** Built once per code for a while in this instance: the 402 step starts it, the paid call reuses it. */
const built = new Map<string, { at: number; value: Promise<Awaited<ReturnType<typeof companyDigest>>> }>();
function build(code: string) {
  const hit = built.get(code);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  const value = companyDigest(code);
  built.set(code, { at: Date.now(), value });
  value.catch(() => built.delete(code));
  if (built.size > 200) built.delete(built.keys().next().value!);
  return value;
}

async function handler(req: NextRequest): Promise<NextResponse> {
  const code = codeOf(req);
  try {
    const body = await build(code);
    // 4xx / 5xx cancel settlement: nothing is charged.
    if (!body) return NextResponse.json({ error: "no_documents", code, source: SOURCE_LABEL }, { status: 404 });
    return NextResponse.json(body);
  } catch (err) {
    built.delete(code);
    // EDINET not answering is 502 edinet_unavailable; anything else is a fault here, 500 internal_error, so the two
    // are told apart. Both cancel settlement: nothing is charged.
    if (err instanceof DigestUnavailable) return NextResponse.json({ error: "edinet_unavailable", message: err.message, source: SOURCE_LABEL }, { status: 502 });
    console.error("edinet company digest", code, err);
    return NextResponse.json({ error: "internal_error", message: err instanceof Error ? err.message : String(err), code, source: SOURCE_LABEL }, { status: 500 });
  }
}

const paid = withSolanaUsdcAndJpycPaywall(handler, {
  units: EDINET_PRICE_UNITS.company,
  jpyc: EDINET_PRICE_JPYC.company,
  // At most 500 characters: CDP's verify (the JPYC leg) rejects a payload whose resource.description is longer.
  description:
    "One listed Japanese company's EDINET filings in one call, as English text plus JSON (source: EDINET, FSA Japan, PDL1.0): five years of key figures with ROE, ROA, margins and growth; share buybacks by month (last 180 days); tender offers by or for it, with price, period and result (last 365 days); extraordinary reports with their reasons (last 365 days). Read from the filings; no model. Nothing found: 404, not charged. 0.005 USDC on Solana, or 0.75 JPYC on Polygon.",
  resourcePath: "/api/edinet/company/:code",
});

export const GET = async (req: NextRequest): Promise<NextResponse> => {
  const code = codeOf(req);
  if (!TSE_CODE.test(code)) {
    return withPublicCors(async () =>
      NextResponse.json({ error: "bad_code", message: "code must be a 4-character TSE code such as 7203 or 593A", code }, { status: 400 }),
    )(req);
  }
  const res = await paid(req);
  // While the buyer signs, read the filings so the paid call answers within the payment's validity.
  if (res.status === 402) after(() => build(code).catch(() => undefined));
  return res;
};

export const OPTIONS = corsPreflight;
