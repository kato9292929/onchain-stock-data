/**
 * Solana stock tokens → the US company's SEC disclosures (ticker / symbol / mint, tender offers, 13D/13G, 8-K) and
 * the off-hours signals. SEC is mocked: no network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

process.env.RECEIPT_SIGNING_KEY ??= randomBytes(32).toString("base64url"); // test-only, throwaway

const { NextRequest } = await import("next/server");
const { setSecFetch } = await import("../../lib/sec-fetch.ts");
const { resolveToken } = await import("../../lib/solana-stocks.ts");
const { marketState, nextOpen, publishedAt, fromEt, etIso, isTradingDay } = await import("../../lib/us-market.ts");
const { groupOffers, readExtensions, readPrice, readExpiration } = await import("../../lib/sec-tender.ts");
const { parseSchedule13, changes } = await import("../../lib/sec-13dg.ts");
const { candidates, offHoursDay, KEEP_8K_ITEMS } = await import("../../lib/solana-stocks-signals.ts");

const FILE = JSON.parse(readFileSync("data/solana-stocks.json", "utf8"));

// ── a mock SEC ────────────────────────────────────────────────────────────────

const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const TICKERS = {
  0: { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." },
  1: { cik_str: 1792044, ticker: "VTRS", title: "Viatris Inc." },
};
const header = ({ acc, form, accepted, filed, items = [], cik = "0000320193" }) =>
  [
    `<ACCESSION-NUMBER>${acc}`,
    `<TYPE>${form}`,
    `<FILING-DATE>${filed}`,
    `<ACCEPTANCE-DATETIME>${accepted}`,
    ...items.map((i) => `<ITEMS>${i}`),
    `<FILER>`,
    `<COMPANY-DATA>`,
    `<CONFORMED-NAME>Apple Inc.`,
    `<CIK>${cik}`,
    `</COMPANY-DATA>`,
    `</FILER>`,
  ].join("\n");

/** routes: [regex, () => Response] — first match wins; anything else is a 404. */
function mockSec(routes) {
  const calls = [];
  setSecFetch(async (url) => {
    calls.push(url);
    for (const [re, f] of routes) if (re.test(url)) return f(url);
    return new Response("not found", { status: 404 });
  });
  return calls;
}
const tickersRoute = [/company_tickers\.json$/, () => json(TICKERS)];
const emptySearch = [/efts\.sec\.gov/, () => json({ hits: { total: { value: 0 }, hits: [] } })];

// ── 1. three inputs, one company ────────────────────────────────────────────────

test("ticker, token symbol and mint resolve to the same company", () => {
  const a = resolveToken("AAPL", FILE);
  const b = resolveToken("AAPLx", FILE);
  const c = resolveToken("XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp", FILE);
  const d = resolveToken("aapl", FILE);
  assert.equal(a.ticker, "AAPL");
  assert.equal(a.matched_by, "ticker");
  assert.equal(b.ticker, "AAPL");
  assert.equal(b.matched_by, "token_symbol");
  assert.equal(b.token.solana_mint, "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp");
  assert.equal(c.ticker, "AAPL");
  assert.equal(c.matched_by, "solana_mint");
  assert.equal(c.token.symbol, "AAPLx");
  assert.equal(d.ticker, "AAPL");
});

test("a symbol that uppercases to another ticker stays its own company (AMPx → AMP, AMPX → AMPX)", () => {
  assert.equal(resolveToken("AMPx", FILE).ticker, "AMP");
  assert.equal(resolveToken("AMPX", FILE).ticker, "AMPX");
  assert.equal(resolveToken("NOPE_NOT_A_TOKEN", FILE), null);
  assert.equal(resolveToken("1111111111111111111111111111111111", FILE), null);
});

// ── 2. market hours in New York ─────────────────────────────────────────────────

test("NYSE holiday: closed all day; next open is the next trading day", () => {
  const thanksgiving = fromEt("2026-11-26", "12:00");
  assert.equal(isTradingDay("2026-11-26"), false);
  assert.equal(marketState(thanksgiving).state, "closed_day");
  assert.equal(etIso(nextOpen(thanksgiving)), "2026-11-27T09:30:00-05:00");
});

test("half day: the session ends at 13:00", () => {
  assert.equal(marketState(fromEt("2026-11-27", "12:59")).state, "open");
  assert.equal(marketState(fromEt("2026-11-27", "13:30")).state, "after_close");
  assert.equal(etIso(nextOpen(fromEt("2026-11-27", "13:30"))), "2026-11-30T09:30:00-05:00");
  assert.equal(marketState(fromEt("2026-12-24", "14:00")).state, "after_close");
});

test("DST switch days: the open is 09:30 New York time on both sides", () => {
  // Spring forward 2026-03-08 (Sunday): Friday 03-06 is EST (UTC-5), Monday 03-09 EDT (UTC-4).
  assert.equal(fromEt("2026-03-06", "09:30").toISOString(), "2026-03-06T14:30:00.000Z");
  assert.equal(fromEt("2026-03-09", "09:30").toISOString(), "2026-03-09T13:30:00.000Z");
  assert.equal(marketState(new Date("2026-03-09T13:29:00Z")).state, "pre_market");
  assert.equal(marketState(new Date("2026-03-09T13:31:00Z")).state, "open");
  assert.equal(marketState(new Date("2026-03-08T15:00:00Z")).state, "closed_day");
  assert.equal(etIso(nextOpen(new Date("2026-03-07T15:00:00Z"))), "2026-03-09T09:30:00-04:00");
  // Fall back 2026-11-01 (Sunday): Friday 10-30 EDT, Monday 11-02 EST.
  assert.equal(fromEt("2026-10-30", "16:00").toISOString(), "2026-10-30T20:00:00.000Z");
  assert.equal(fromEt("2026-11-02", "16:00").toISOString(), "2026-11-02T21:00:00.000Z");
  assert.equal(marketState(new Date("2026-11-02T20:30:00Z")).state, "open");
  assert.equal(marketState(new Date("2026-11-02T21:01:00Z")).state, "after_close");
  assert.equal(etIso(nextOpen(new Date("2026-10-31T12:00:00Z"))), "2026-11-02T09:30:00-05:00");
});

test("an 8-K accepted after 17:30 is published at 06:00 on its (next-day) filing date", () => {
  const accepted = fromEt("2026-12-10", "17:45");
  const p = publishedAt(accepted, "2026-12-11");
  assert.equal(p.basis, "filing_date_0600_et");
  assert.equal(etIso(p.at), "2026-12-11T06:00:00-05:00");
  assert.equal(marketState(p.at).state, "pre_market");
  assert.equal(etIso(nextOpen(p.at)), "2026-12-11T09:30:00-05:00");
  // A Form 4 / 13D accepted at 17:45 keeps that day's date: its acceptance time is its publication.
  const q = publishedAt(accepted, "2026-12-10");
  assert.equal(q.basis, "acceptance_time");
  assert.equal(marketState(q.at).state, "after_close");
  // Friday after 17:30 → Monday's filing date → 06:00 Monday.
  const f = publishedAt(fromEt("2026-12-11", "18:00"), "2026-12-14");
  assert.equal(etIso(f.at), "2026-12-14T06:00:00-05:00");
});

// ── 3. tender offers: grouping, amendments, extensions ─────────────────────────

const row = (form, accepted, file_number, accession = `${form}-${accepted}`) => ({
  form,
  filing_date: accepted.slice(0, 10),
  accepted_at: accepted,
  accession,
  primary_document: "d.htm",
  primary_doc_description: null,
  items: [],
  file_number,
});

test("tender filings group into one card per offer, amendments and the 14D-9 attached", () => {
  const rows = [
    row("SC TO-T", "2026-08-01T12:00:00.000Z", "005-1"),
    row("SC 14D9", "2026-08-02T12:00:00.000Z", "005-1"),
    row("SC TO-T/A", "2026-08-20T12:00:00.000Z", "005-1"),
    row("SC TO-T/A", "2026-09-01T12:00:00.000Z", "005-1"),
    row("SC 14D9/A", "2026-09-02T12:00:00.000Z", "005-1"),
    row("SC TO-I", "2026-10-01T12:00:00.000Z", "005-2"),
    row("SC TO-I/A", "2026-10-15T12:00:00.000Z", "005-2"),
    row("8-K", "2026-10-02T12:00:00.000Z", ""),
  ];
  const g = groupOffers(rows);
  assert.equal(g.length, 2);
  assert.equal(g[0].family, "I"); // newest first
  assert.deepEqual(g[0].rows.map((r) => r.form), ["SC TO-I", "SC TO-I/A"]);
  assert.deepEqual(g[1].rows.map((r) => r.form), ["SC TO-T", "SC 14D9", "SC TO-T/A", "SC TO-T/A", "SC 14D9/A"]);
});

test("extension history: every date in a sentence, regulatory waiting periods left out", () => {
  const text =
    "The Offer was initially scheduled to expire at one minute after 11:59 p.m., New York City time, on September 30, 2026. " +
    "The Offer was first extended until one minute after 11:59 p.m., New York City time, on October 7, 2026, and was further extended until one minute after 11:59 p.m., New York City time, on October 15, 2026. " +
    "The waiting period under the HSR Act was extended until 11:59 p.m. on October 20, 2026.";
  assert.deepEqual(readExtensions(text).map((x) => x.value.date), ["2026-10-07", "2026-10-15"]);
  assert.equal(readExpiration("The Offer will expire at one minute after 11:59 p.m., New York City time, on September 30, 2026, unless extended.").value.date, "2026-09-30");
  assert.equal(readPrice("common stock, par value $0.001 per share, for $10.50 per Share, net to the seller in cash").value.usd, "10.50");
});

// ── 4. 13D / 13G XML ───────────────────────────────────────────────────────────

const x13d = (pct, shares, prev = "") => `<edgarSubmission><headerData><submissionType>SCHEDULE 13D${prev ? "/A" : ""}</submissionType></headerData>
<formData><coverPageHeader><securitiesClassTitle>Common Stock</securitiesClassTitle><dateOfEvent>12/01/2026</dateOfEvent>
${prev ? `<previousAccessionNumber>${prev}</previousAccessionNumber>` : ""}<issuerInfo><issuerCIK>0000320193</issuerCIK><issuerCusipNumber>037833100</issuerCusipNumber><issuerName>Apple Inc.</issuerName></issuerInfo></coverPageHeader>
<reportingPersons><reportingPersonInfo><reportingPersonCIK>0001111111</reportingPersonCIK><reportingPersonName>Activist &amp; Co LP</reportingPersonName>
<aggregateAmountOwned>${shares}.00</aggregateAmountOwned><percentOfClass>${pct}</percentOfClass><typeOfReportingPerson>PN</typeOfReportingPerson></reportingPersonInfo></reportingPersons>
<items1To7><item4><transactionPurpose>The Reporting Persons intend to seek board representation.</transactionPurpose></item4></items1To7></formData></edgarSubmission>`;

test("13D XML: holder, percent, shares, Item 4 as written; change from the previous filing", () => {
  const now = parseSchedule13(x13d("8.4", "1200000", "0001111111-26-000001"));
  const prev = parseSchedule13(x13d("5.9", "850000"));
  assert.equal(now.form, "SCHEDULE 13D/A");
  assert.equal(now.event_date, "2026-12-01");
  assert.equal(now.reporting_persons[0].name, "Activist & Co LP");
  assert.equal(now.reporting_persons[0].shares, "1200000");
  assert.equal(now.purpose, "The Reporting Persons intend to seek board representation.");
  assert.equal(now.previous_accession, "0001111111-26-000001");
  const ch = changes(now, prev);
  assert.equal(ch[0].change_pct_points, "2.50");
  assert.equal(ch[0].change_shares, "350000");
  assert.equal(changes(prev, null)[0].change_pct_points, null);
});

// ── 5. signals: candidates and a mocked day ───────────────────────────────────

test("candidates keep only covered companies and the listed 8-K items", () => {
  const covered = { byCik: new Map([["0000320193", ["AAPL"]]]) };
  const hits = [
    { adsh: "a1", form: "8-K", ciks: ["0000320193"], items: ["2.02", "9.01"] },
    { adsh: "a2", form: "8-K", ciks: ["0000320193"], items: ["7.01", "9.01"] },
    { adsh: "a3", form: "8-K", ciks: ["0000999999"], items: ["2.02"] },
    { adsh: "a4", form: "SC TO-T", ciks: ["0000320193", "0000888888"] },
    { adsh: "a1", form: "8-K", ciks: ["0000320193"], items: ["2.02"] },
  ];
  assert.deepEqual(candidates(hits, covered).map((c) => c.accession), ["a1", "a4"]);
  assert.ok(KEEP_8K_ITEMS.includes("5.02"));
});

test("a mocked day: an 8-K after 17:30 is a signal at 06:00; one in session is not", async () => {
  const efts = {
    "8-K": [
      { adsh: "0000320193-26-000101", form: "8-K", ciks: ["0000320193"], items: ["2.02", "9.01"], display_names: ["Apple Inc.  (AAPL)  (CIK 0000320193)"] },
      { adsh: "0000320193-26-000102", form: "8-K", ciks: ["0000320193"], items: ["5.02"] },
    ],
  };
  const headers = {
    "0000320193-26-000101": header({ acc: "0000320193-26-000101", form: "8-K", accepted: "20261210174500", filed: "20261211", items: ["2.02", "9.01"] }),
    "0000320193-26-000102": header({ acc: "0000320193-26-000102", form: "8-K", accepted: "20261210110000", filed: "20261210", items: ["5.02"] }),
  };
  mockSec([
    tickersRoute,
    [/efts\.sec\.gov/, (u) => json({ hits: { total: { value: (efts[new URL(u).searchParams.get("forms")] ?? []).length }, hits: (efts[new URL(u).searchParams.get("forms")] ?? []).map((s) => ({ _source: s })) } })],
    [/\.hdr\.sgml$/, (u) => new Response(headers[u.split("/").pop().replace(".hdr.sgml", "")] ?? "", { status: 200 })],
  ]);
  const d = await offHoursDay("2026-12-10", FILE, new Date("2026-12-11T15:00:00Z"));
  assert.equal(d.complete, true);
  assert.equal(d.considered, 2);
  assert.equal(d.in_session, 1);
  assert.equal(d.signals.length, 1);
  const s = d.signals[0];
  assert.equal(s.published_at, "2026-12-11T06:00:00-05:00");
  assert.equal(s.published_basis, "filing_date_0600_et");
  assert.equal(s.next_regular_open, "2026-12-11T09:30:00-05:00");
  assert.ok(s.solana_tokens.some((t) => t.symbol === "AAPLx" && t.solana_mint === "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp"));
  setSecFetch(null);
});

// ── 6. what is never charged ──────────────────────────────────────────────────

const ticker = await import("../../app/api/solana-stocks/[ticker]/route.ts");
const signals = await import("../../app/api/solana-stocks/signals/route.ts");
const call = (mod, url, params) => mod.GET(new NextRequest(url), params ? { params: Promise.resolve(params) } : undefined);
const noCharge = (res) => {
  assert.equal(res.headers.get("PAYMENT-REQUIRED"), null);
  assert.equal(res.headers.get("PAYMENT-RESPONSE"), null);
};

test("unknown ticker → 404, not charged", async () => {
  mockSec([tickersRoute]);
  const res = await call(ticker, "https://osd.x402jp.com/api/solana-stocks/ZZZZZZZ?view=full", { ticker: "ZZZZZZZ" });
  assert.equal(res.status, 404);
  noCharge(res);
  setSecFetch(null);
});

test("a covered company with no tender offer, 13D/13G or 8-K → 404 no_documents, not charged", async () => {
  mockSec([tickersRoute, [/submissions\/CIK0000320193\.json$/, () => json({ cik: "320193", name: "Apple Inc.", tickers: ["AAPL"], filings: { recent: { form: [], filingDate: [], acceptanceDateTime: [], accessionNumber: [], primaryDocument: [], primaryDocDescription: [], items: [], fileNumber: [] }, files: [] } })]]);
  const res = await call(ticker, "https://osd.x402jp.com/api/solana-stocks/AAPLx?view=full", { ticker: "AAPLx" });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, "no_documents");
  noCharge(res);
  setSecFetch(null);
});

test("SEC down → 502, not charged", async () => {
  mockSec([tickersRoute, [/submissions/, () => new Response("busy", { status: 503 })]]);
  const res = await call(ticker, "https://osd.x402jp.com/api/solana-stocks/VTRSx?view=full", { ticker: "VTRSx" });
  assert.equal(res.status, 502);
  noCharge(res);
  setSecFetch(null);
});

test("signals: a day with none is free (200); a bad or uncovered date is 400", async () => {
  mockSec([tickersRoute, emptySearch]);
  const ok = await call(signals, "https://osd.x402jp.com/api/solana-stocks/signals?date=2026-11-26");
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual(body.signals, []);
  noCharge(ok);
  for (const q of ["", "2026-13-45x", "2025-06-02", "2099-01-02"]) {
    const r = await call(signals, q ? `https://osd.x402jp.com/api/solana-stocks/signals?date=${q}` : "https://osd.x402jp.com/api/solana-stocks/signals");
    assert.equal(r.status, 400, q);
    noCharge(r);
  }
  setSecFetch(null);
});

test("a malformed %-escape is a 404, not a crash; nothing charged", async () => {
  mockSec([tickersRoute]);
  const res = await call(ticker, "https://osd.x402jp.com/api/solana-stocks/%E0?view=full", { ticker: "%E0" });
  assert.equal(res.status, 404);
  noCharge(res);
  setSecFetch(null);
});

test("a previous accession written by the filer is used in a URL only when well formed", async () => {
  const { readSchedule13 } = await import("../../lib/sec-13dg.ts");
  const calls = mockSec([[/primary_doc\.xml$/, () => new Response(x13d("8.4", "1200000", "../../../evil?x=1"))]]);
  const r = await readSchedule13("320193", "0001111111-26-000009");
  assert.equal(r.previous, null);
  assert.match(r.previous_note, /not well formed/);
  assert.equal(calls.length, 1);
  setSecFetch(null);
});
