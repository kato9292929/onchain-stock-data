/**
 * 2026-12-11 19:03Z: a Solana payment for VTRSx expired (PayAI "BlockhashNotFound", 51 s from signing) while the
 * paid call read SEC. Now the unpaid 402 starts the build and stores it; the paid call only reads it, or answers
 * 503 (not charged) rather than settle late. SEC mocked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

process.env.RECEIPT_SIGNING_KEY ??= randomBytes(32).toString("base64url");
process.env.INTERNAL_API_KEY = "test-internal";

const { NextRequest } = await import("next/server");
const { MemoryPrebuiltStore, setPrebuiltStore, mayPrebuild, PREBUILD_BUDGET_PER_HOUR, within, readPrebuilt } = await import("../../lib/prebuilt.ts");
const { setSecFetch } = await import("../../lib/sec-fetch.ts");

test("one build per key at a time, and an hourly budget across keys", async () => {
  setPrebuiltStore(new MemoryPrebuiltStore());
  assert.equal(await mayPrebuild("a"), true);
  assert.equal(await mayPrebuild("a"), false); // locked
  let started = 1;
  for (let i = 0; i < PREBUILD_BUDGET_PER_HOUR + 5; i++) if (await mayPrebuild(`k${i}`)) started += 1;
  assert.equal(started, PREBUILD_BUDGET_PER_HOUR);
});

test("a store that is down: no unpaid build, no stored answer", async () => {
  const down = { get: async () => { throw new Error("x"); }, set: async () => { throw new Error("x"); }, claim: async () => { throw new Error("x"); }, incr: async () => { throw new Error("x"); } };
  setPrebuiltStore(down);
  assert.equal(await mayPrebuild("z"), false);
  assert.equal(await readPrebuilt("z"), null);
});

test("within: the value, or null after the wait", async () => {
  assert.equal(await within(Promise.resolve(3), 50), 3);
  assert.equal(await within(new Promise((r) => setTimeout(() => r(1), 200)), 20), null);
});

/**
 * The 402 needs each settlement service's supported kinds. Answer them here, so the test needs no network
 * (offline, both fetches fail and the route answers 503 instead of 402). Any other host is not expected.
 */
const FEE_PAYER = "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww";
const KINDS = {
  kinds: ["solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "eip155:8453", "eip155:137"].map((network) => ({
    x402Version: 2,
    scheme: "exact",
    network,
    ...(network.startsWith("solana:") ? { extra: { feePayer: FEE_PAYER } } : {}),
  })),
  extensions: [],
  signers: {},
};
function offlineFacilitators() {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (/\/supported$/.test(new URL(String(url)).pathname)) return json(KINDS);
    throw new Error(`unexpected fetch ${url}`);
  };
  return () => (globalThis.fetch = real);
}

const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
const SUBS = {
  cik: "1792044",
  name: "Viatris Inc.",
  tickers: ["VTRS"],
  filings: {
    recent: {
      form: ["8-K"], filingDate: ["2026-12-01"], acceptanceDateTime: ["2026-12-01T21:05:00.000Z"], accessionNumber: ["0001792044-26-000050"],
      primaryDocument: ["d.htm"], primaryDocDescription: ["8-K"], items: ["2.02,9.01"], fileNumber: ["001-39695"],
    },
    files: [],
  },
};

test("the paid call answers from the stored build without reading SEC archives", async () => {
  setPrebuiltStore(new MemoryPrebuiltStore());
  const restoreFetch = offlineFacilitators();
  const archive = [];
  setSecFetch(async (url) => {
    if (/company_tickers\.json$/.test(url)) return json({ 0: { cik_str: 1792044, ticker: "VTRS", title: "Viatris Inc." } });
    if (/submissions\/CIK0001792044\.json$/.test(url)) return json(SUBS);
    archive.push(url);
    return new Response("nf", { status: 404 });
  });
  const m = await import("../../app/api/solana-stocks/[ticker]/route.ts");
  const url = "https://osd.x402jp.com/api/solana-stocks/VTRSx?view=full";
  // The unpaid 402 starts the build (outside a request, `later` runs it at once).
  const challenge = await m.GET(new NextRequest(url), { params: Promise.resolve({ ticker: "VTRSx" }) });
  assert.equal(challenge.status, 402);
  for (let i = 0; i < 50 && !(await readPrebuilt("osd:usdisc:v1:1792044")); i++) await new Promise((r) => setTimeout(r, 50));
  const stored = await readPrebuilt("osd:usdisc:v1:1792044");
  assert.ok(stored, "stored after the 402");
  assert.match(stored.stamp, /^\d{4}-\d{2}-\d{2}:0001792044-26-000050$/);
  const before = archive.length;
  // The handler (internal key: no payment step) reads it.
  const paid = await m.GET(new NextRequest(url, { headers: { "x-internal-key": "test-internal" } }), { params: Promise.resolve({ ticker: "VTRSx" }) });
  assert.equal(paid.status, 200);
  const body = await paid.json();
  assert.equal(body.resolved.ticker, "VTRS");
  assert.equal(body.current_reports.length, 1);
  assert.equal(archive.length, before, "no SEC archive read at pay time");
  setSecFetch(null);
  restoreFetch();
});
