import { NextRequest, NextResponse } from "next/server";
import { etParts } from "@/lib/us-market";
import { later, mayPrebuild, readPrebuilt, within, writePrebuilt } from "@/lib/prebuilt";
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
import { getSubmissions, type Submissions } from "@/lib/sec-filings";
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

/** The stored answer is valid for the company's filings as they were (its newest accession) and for one New York
 * date (a tender offer's "open" / "expired" depends on the day). */
const stampOf = (subs: Submissions) => `${etParts(new Date()).date}:${subs.rows[0]?.accession ?? "none"}`;
const keyOf = (cik: number) => `osd:usdisc:v1:${cik}`;
type Stored = { stamp: string; us: Awaited<ReturnType<typeof usDisclosures>> };
const STORED_TTL_S = 6 * 3600;
/** A paid call waits this long for a build, then answers 503 (not charged): the payment must settle in time. */
const PAID_WAIT_MS = 20_000;

/** One build per company in flight in this instance. */
const inflight = new Map<number, Promise<Stored["us"]>>();
function buildAndStore(cik: number, subs: Submissions): Promise<Stored["us"]> {
  const running = inflight.get(cik);
  if (running) return running;
  const p = usDisclosures(cik, subs, new Date()).then(async (us) => {
    await writePrebuilt(keyOf(cik), { stamp: stampOf(subs), us } satisfies Stored, STORED_TTL_S);
    return us;
  });
  inflight.set(cik, p);
  p.finally(() => inflight.delete(cik)).catch(() => undefined);
  return p;
}
async function stored(cik: number, subs: Submissions): Promise<Stored["us"] | null> {
  const hit = await readPrebuilt<Stored>(keyOf(cik));
  return hit && hit.stamp === stampOf(subs) ? hit.us : null;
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
      let us = await stored(hit.cik, subs);
      if (!us) {
        const p = buildAndStore(hit.cik, subs);
        us = await within(p, PAID_WAIT_MS);
        if (!us) {
          later(() => p);
          return NextResponse.json(
            { error: "building", message: "Still reading this company's SEC filings. Retry in a minute; nothing was charged." },
            { status: 503, headers: { "Retry-After": "30" } },
          );
        }
      }
      return NextResponse.json({ resolved: resolution(r, subs.cik), ...body, ...us });
    } catch (e) {
      if (e instanceof SecUnavailable) return secDown(e);
      console.error(`[solana-stocks] ${r.ticker}:`, e);
      return NextResponse.json({ error: "internal_error", message: "This seller failed to build the answer. Nothing was charged." }, { status: 500 });
    }
  },
  {
    units: US_PRICE.stock.units,
    jpyc: US_PRICE.stock.jpyc,
    l402: "us_stock", // also sold over Lightning (L402), lib/l402-prices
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
    const res = await paidGet(req);
    // The unpaid 402 starts the build, so the paid call only reads it (a Solana payment expires about a minute
    // after signing). Bounded: one build per company at a time, PREBUILD_BUDGET_PER_HOUR an hour (lib/prebuilt).
    if (res.status === 402 && res.headers.has("PAYMENT-REQUIRED")) {
      const c = cik.cik;
      later(async () => {
        if (await stored(c, subs)) return;
        if (!(await mayPrebuild(`usdisc:${c}`))) return;
        await buildAndStore(c, subs).catch(() => undefined);
      });
    }
    return res;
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
