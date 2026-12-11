import { NextRequest, NextResponse } from "next/server";
import {
  withSolanaUsdcAndJpycPaywall,
  withPublicCors,
  corsPreflight,
} from "@/lib/x402-route";
import { PUBLIC_BASE_URL, US_PRICE } from "@/lib/x402";
import { OSD_DISCOVERY } from "@/lib/edinet-discovery";
import { freeMeta } from "@/lib/free-notice";
import { loadSolanaStocks } from "@/lib/solana-stocks-load";
import { PAID_DESCRIPTION, freeBody, fullBody, resolveToken, type Resolved } from "@/lib/solana-stocks";
import { cikFor } from "@/lib/edgar";
import { getSubmissions } from "@/lib/sec-filings";
import { SecUnavailable } from "@/lib/sec-fetch";
import { hasDisclosures, usDisclosures } from "@/lib/solana-stocks-sec";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Cold cache: the company's filing list, up to 3 tender offers' documents, 10 Schedule 13D/13G XMLs and the XBRL
// concepts, at most 8 SEC requests a second. Archive documents are then cached for 30 days.
export const maxDuration = 60;

/**
 * GET /api/solana-stocks/{ticker | token symbol | Solana mint}
 *   FREE — which company the token is (ticker, SEC CIK, the token named), its tokens, next earnings, condition counts.
 * GET /api/solana-stocks/{…}?view=full
 *   PAID (x402: Solana USDC or Polygon JPYC) — the underlying company's own disclosures read from each filing:
 *   tender offers (SC TO-T / SC TO-I / SC 14D9, one card per offer), Schedule 13D / 13G (XML), 8-K items, XBRL
 *   financials (lib/solana-stocks-sec.ts).
 *
 * Never charged: an unknown token (404), a company that does not file with the SEC (the free view), a filer with no
 * tender, 13D/13G or 8-K filing (404), SEC unreachable (502). Each is answered before any payment is asked for.
 */

/** The path segment as written: a mint is case-sensitive, so it is not upper-cased here. */
function inputOf(req: NextRequest): string {
  const seg = new URL(req.url).pathname.split("/").filter(Boolean);
  const last = seg[seg.length - 1] ?? "";
  try {
    return decodeURIComponent(last).trim();
  } catch {
    return last.trim(); // a malformed %-escape: resolves to nothing → 404
  }
}

const resolution = (r: Resolved, cik: string | null) => ({
  input: r.input,
  matched_by: r.matched_by,
  ticker: r.ticker,
  cik,
  token: r.token,
});

/** Built once per company for a while in this instance: the 402 step starts it, the paid call reuses it. */
const built = new Map<number, { at: number; value: ReturnType<typeof usDisclosures> }>();
function build(cik: number, subs: Awaited<ReturnType<typeof getSubmissions>>) {
  const hit = built.get(cik);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  const value = usDisclosures(cik, subs!, new Date());
  built.set(cik, { at: Date.now(), value });
  value.catch(() => built.delete(cik));
  if (built.size > 200) built.delete(built.keys().next().value!);
  return value;
}

const notFound = (input: string) => NextResponse.json({ error: "not_found", message: "No Solana stock token has this ticker, symbol or mint.", input }, { status: 404 });
const secDown = (e: unknown) =>
  NextResponse.json({ error: "sec_unavailable", message: e instanceof Error ? e.message : String(e), charged: false }, { status: 502 });

const paidGet = withSolanaUsdcAndJpycPaywall(
  async (req: NextRequest) => {
    const { file, rec, today } = await loadSolanaStocks();
    const r = resolveToken(inputOf(req), file);
    if (!r) return notFound(inputOf(req));
    const body = fullBody(r.ticker, file, rec, today);
    if (!body) return notFound(inputOf(req));
    try {
      const hit = await cikFor(r.ticker);
      if (!hit) return NextResponse.json({ error: "not_an_sec_filer", ticker: r.ticker }, { status: 404 });
      const subs = await getSubmissions(hit.cik);
      if (!subs || !hasDisclosures(subs.rows)) return NextResponse.json({ error: "no_documents", ticker: r.ticker }, { status: 404 });
      const us = await build(hit.cik, subs);
      return NextResponse.json({ resolved: resolution(r, subs.cik), ...body, ...us });
    } catch (e) {
      built.clear();
      if (e instanceof SecUnavailable) return secDown(e);
      console.error(`[solana-stocks] ${r.ticker}:`, e);
      return NextResponse.json({ error: "internal_error", message: "This seller failed to build the answer. Nothing was charged." }, { status: 500 });
    }
  },
  {
    units: US_PRICE.stock.units,
    jpyc: US_PRICE.stock.jpyc,
    description: PAID_DESCRIPTION,
    extensions: OSD_DISCOVERY.solana_stocks(),
    resourcePath: "/api/solana-stocks/:ticker?view=full",
  },
);

export const GET = async (req: NextRequest): Promise<NextResponse> => {
  if (req.method === "OPTIONS") return corsPreflight();
  const input = inputOf(req);
  const wantsFull = new URL(req.url).searchParams.get("view") === "full";

  let loaded;
  try {
    loaded = await loadSolanaStocks();
  } catch {
    return withPublicCors(async () => NextResponse.json({ error: "token list unavailable" }, { status: 503 }))(req);
  }
  const { file, rec, today } = loaded;
  const r = resolveToken(input, file);
  if (!r) return withPublicCors(async () => notFound(input))(req);

  let cik: { cik: number; title: string } | null = null;
  try {
    cik = await cikFor(r.ticker);
  } catch (e) {
    if (wantsFull) return withPublicCors(async () => secDown(e))(req);
  }

  // The paid view is the company's SEC disclosures: asked for only when there are some.
  if (wantsFull && cik) {
    let subs;
    try {
      subs = await getSubmissions(cik.cik);
    } catch (e) {
      return withPublicCors(async () => secDown(e))(req);
    }
    if (!subs || !hasDisclosures(subs.rows)) {
      return withPublicCors(async () =>
        NextResponse.json({ error: "no_documents", message: "No tender offer, Schedule 13D/13G or 8-K filing for this company. Not charged.", resolved: resolution(r, subs?.cik ?? null) }, { status: 404 }),
      )(req);
    }
    // No work ahead of payment: an unpaid 402 must not make SEC fetches (cost, and SEC's 10 req/s).
    return paidGet(req);
  }

  // Nothing to sell (not an SEC filer — an ETF or a non-US listing), or the free view asked for.
  const self = encodeURIComponent(input);
  return withPublicCors(async () =>
    NextResponse.json({
      ...freeMeta(file.updated_at ?? null),
      resolved: resolution(r, cik ? String(cik.cik).padStart(10, "0") : null),
      ...freeBody(r.ticker, file, rec, today),
      // Where the paid view is (Bazaar lists this route without its query): charged only for an SEC filer.
      full: {
        url: `${PUBLIC_BASE_URL}/api/solana-stocks/${self}?view=full`,
        price_usdc: US_PRICE.stock.usdc,
        network: "solana",
        scheme: "exact",
        price_jpyc: US_PRICE.stock.jpyc,
        jpyc_network: "polygon",
        charged: "SEC filers with a tender offer, Schedule 13D/13G or 8-K filing only",
        contains: "tender offers (SC TO-T / SC TO-I / SC 14D9), Schedule 13D / 13G holders, 8-K items, XBRL financials",
      },
    }),
  )(req);
};

export const OPTIONS = corsPreflight;
