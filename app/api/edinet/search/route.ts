import { NextRequest, NextResponse } from "next/server";
import { withPublicCors, corsPreflight } from "@/lib/x402-route";
import { getCodeList } from "@/lib/edinet-codelist";
import { searchCompanies } from "@/lib/edinet-search";
import { marketOf } from "@/lib/edinet-market";
import { SOURCE_LABEL } from "@/lib/edinet";
import { PUBLIC_BASE_URL } from "@/lib/x402";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * FREE: find a company listed in Japan by name or securities code, to call the per-call EDINET endpoints with.
 * Same matching as the MCP tool search_company (EDINET's code list: English name, Japanese name, reading, code),
 * plus the Tokyo Stock Exchange market segment from JPX's listing master. No payment, no key.
 */
async function handler(req: NextRequest): Promise<NextResponse> {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (!q || q.length > 100) {
    return NextResponse.json({ error: "bad_query", message: "q is a company name or securities code, 1-100 characters (e.g. softbank, ソフトバンク, 7203)" }, { status: 400 });
  }
  const limit = Math.min(20, Math.max(1, Number(url.searchParams.get("limit")) || 10));
  const names = await getCodeList();
  if (!names) return NextResponse.json({ error: "edinet_unavailable", message: "EDINET's code list could not be read", source: SOURCE_LABEL }, { status: 502 });
  const rows = searchCompanies(names, q, limit);
  const markets = rows.map((r) => marketOf(r.code));
  const res = NextResponse.json({
    query: q,
    count: rows.length,
    companies: rows.map(({ exact: _e, word: _w, by_reading, ...r }, i) => ({ // eslint-disable-line @typescript-eslint/no-unused-vars
      ...r,
      market: markets[i]?.market ?? null,
      market_ja: markets[i]?.market_ja ?? null,
      ...(by_reading ? { matched_by: "reading of the Japanese name" } : {}),
      company_url: `${PUBLIC_BASE_URL}/api/edinet/company/${r.code}`,
    })),
    markets_as_of: markets.find((m) => m)?.as_of ?? null,
    names_source: "EDINET code list (Financial Services Agency, Japan), PDL1.0",
    markets_source: "JPX listed company master (data_j.xlsx)",
    source: SOURCE_LABEL,
  });
  res.headers.set("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
  return res;
}

export const GET = withPublicCors(handler);
export const OPTIONS = corsPreflight;
