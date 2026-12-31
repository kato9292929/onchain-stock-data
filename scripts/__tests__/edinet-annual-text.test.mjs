/**
 * /api/edinet/text/{code}: one item of the latest annual securities report, Japanese with English (the owner's work
 * order of 2026-12-28). No model is called here: the store and the model are stubs.
 *
 *   - the item's text blocks are read by element, paragraphs keep tables whole
 *   - paragraphs are translated in batches, kept one by one; a number lost is retried once on its own
 *   - no model call before payment (the 402, the free list, L402's challenge)
 *   - translation that does not finish → 503, not settled; what was done is kept
 *   - no L402 invoice before the item's English is kept
 *   - the monthly cap reached → refused free, before any 402 (kept items still sell)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { x402ResourceServer } from "@x402/core/server";
import { registerExactEvmScheme } from "@x402/evm/exact/server";
import { registerExactSvmScheme } from "@x402/svm/exact/server";

const { NextRequest, NextResponse } = await import("next/server");
const x = await import("../../lib/x402.ts");
const { withX402AndInternal } = await import("../../lib/x402-route.ts");
const at = await import("../../lib/edinet-annual-text.ts");
const tr = await import("../../lib/edinet-translate.ts");
const route = await import("../../lib/edinet-text-route.ts");

const RISKS = [
  "１【事業等のリスク】",
  "当社グループの経営成績は、2026年3月期において売上高1,234億円となりました。",
  "",
  "(1) 原材料価格の変動",
  "牛肉の価格が10％上昇した場合、営業利益は約5億円減少します。",
  "区分\t2025年3月期\t2026年3月期",
  "売上高\t1,100\t1,234",
].join("\n");

test("text: the three items are read by their elements; paragraphs keep a table whole", () => {
  const html = `<html><body>
    <ix:nonNumeric name="jpcrp_cor:BusinessRisksTextBlock" contextRef="FilingDateInstant"><p>１【事業等のリスク】</p><p>本文です。</p></ix:nonNumeric>
    <ix:nonNumeric name="jpcrp_cor:BusinessPolicyBusinessEnvironmentIssuesToAddressEtcTextBlock" contextRef="FilingDateInstant"><p>課題</p></ix:nonNumeric>
    <ix:nonNumeric name="jpcrp_cor:OtherTextBlock" contextRef="FilingDateInstant"><p>他</p></ix:nonNumeric>
  </body></html>`;
  const s = at.textBlocksOf([{ name: "0102010_honbun.htm", html }]);
  assert.deepEqual(Object.keys(s).sort(), ["issues", "risks"]);
  assert.equal(s.risks, "１【事業等のリスク】\n本文です。");
  assert.deepEqual(at.paragraphsOf(RISKS), [
    "１【事業等のリスク】",
    "当社グループの経営成績は、2026年3月期において売上高1,234億円となりました。",
    "(1) 原材料価格の変動",
    "牛肉の価格が10％上昇した場合、営業利益は約5億円減少します。",
    "区分\t2025年3月期\t2026年3月期\n売上高\t1,100\t1,234",
  ]);
  assert.equal(at.isTextSection("risks"), true);
  assert.equal(at.isTextSection("toString"), false);
});

/** A store and a model that copies the numbers (or not, for paragraphs matching `lose`). */
function stubs({ lose = null, spent = 0, delayMs = 0, failAll = false } = {}) {
  const kv = new Map();
  const calls = [];
  let spend = spent;
  const store = {
    get: async (k) => kv.get(k) ?? null,
    set: async (k, v) => void kv.set(k, v),
    mget: async (ks) => ks.map((k) => kv.get(k) ?? null),
    mset: async (pairs) => pairs.forEach(([k, v]) => kv.set(k, v)),
    spent: async () => spend,
    addSpend: async (_m, u) => void (spend += u),
  };
  const batch = async (passages) => {
    calls.push(passages);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    if (failAll) throw Object.assign(new Error("overloaded"), { status: 529 });
    return { en: passages.map((p) => (lose && lose.test(p) ? "EN (numbers lost)" : `EN ${p}`)), microUsd: 100 };
  };
  return { kv, calls, spend: () => spend, deps: { store, call: null, batch, now: () => new Date("2026-12-28T00:00:00Z") } };
}

test("text: batches of whole paragraphs up to CHUNK_CHARS, kept one by one, reused without a call", async () => {
  const paras = Array.from({ length: 12 }, (_, i) => `段落${i} ${"あ".repeat(900)}`);
  const b = tr.batchesOf(paras.map((_, i) => i), paras);
  assert.ok(b.length > 1 && b.every((x) => x.reduce((n, i) => n + paras[i].length, 0) <= tr.CHUNK_CHARS));
  assert.deepEqual(b.flat(), paras.map((_, i) => i), "in order, each once");
  const s = stubs();
  const r = await tr.translateParagraphs(paras, s.deps);
  assert.equal(r.status, "done");
  assert.equal(r.ratio, 1);
  assert.equal(s.calls.length, b.length);
  assert.equal(r.paragraphs[3].en, `EN ${paras[3]}`);
  const again = await tr.translateParagraphs(paras, s.deps);
  assert.equal(s.calls.length, b.length, "kept: no second call");
  assert.equal(again.ratio, 1);
});

test("text: a paragraph that loses a number is retried once on its own, then Japanese only (numbers_differ)", async () => {
  const s = stubs({ lose: /10％/ });
  const paras = at.paragraphsOf(RISKS);
  const r = await tr.translateParagraphs(paras, s.deps);
  const bad = r.paragraphs.find((p) => p.ja.includes("10％"));
  assert.equal(bad.status, "numbers_differ");
  assert.equal(bad.en, null);
  assert.deepEqual(bad.missing.sort(), ["10", "5"]);
  assert.equal(s.calls.length, 2, "one batch, then that paragraph alone");
  assert.deepEqual(s.calls[1], [bad.ja]);
  assert.ok(r.ratio < 1 && r.ratio > 0.5);
  // Kept as numbers_differ: not retried by the next buyer.
  await tr.translateParagraphs(paras, s.deps);
  assert.equal(s.calls.length, 2);
});

const T = (sections = { risks: { text: RISKS, doc_id: "S100TEST" } }) => ({
  company: { code: "9887", name_en: "MATSUYA FOODS HOLDINGS CO.,LTD.", name_ja: "株式会社松屋フーズホールディングス" },
  report: { doc_id: "S100TEST", type: "Annual securities report", type_ja: "有価証券報告書", submitted: "2026-06-26", period_end: "2026-03-31", pdf_url: "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100TEST.pdf" },
  sections,
});
const textDeps = (s, extra = {}) => ({ load: async () => T(), translate: () => s.deps, now: () => Date.now(), ...extra });

function facilitator(calls) {
  return {
    getSupported: async () => ({ kinds: [x.POLYGON_NETWORK, x.SOLANA_NETWORK].map((network) => ({ x402Version: 2, network, scheme: "exact", extra: {} })), extensions: [] }),
    verify: async (_p, r) => (calls.push(`verify ${r.network}`), { isValid: true, payer: "0x1111111111111111111111111111111111111111" }),
    settle: async (_p, r) => (calls.push(`settle ${r.network}`), { success: true, transaction: "0xabc", network: r.network, payer: "0x1111111111111111111111111111111111111111" }),
  };
}
const rc = () => {
  const c = x.buildSolanaOnlyRouteConfig(x.solanaUsdcUnits(x.EDINET_PRICE_UNITS.text), "d", "/api/edinet/text/:code");
  return { ...c, accepts: [...c.accepts, x.jpycLeg(x.EDINET_PRICE_JPYC.text)] };
};
async function paywall(handler, calls, opts = {}) {
  const s = new x402ResourceServer([facilitator(calls)]);
  registerExactEvmScheme(s);
  registerExactSvmScheme(s);
  await s.initialize();
  const config = rc();
  const reqs = await s.buildPaymentRequirementsFromOptions(config.accepts, undefined);
  const accepted = reqs[1];
  const nonce = `0x${Math.floor(Math.random() * 1e15).toString(16).padStart(64, "0")}`;
  const header = Buffer.from(JSON.stringify({
    x402Version: 2,
    accepted,
    resource: { url: x.resourceUrl("/api/edinet/text/:code") },
    payload: { signature: "0x00", authorization: { from: "0x1111111111111111111111111111111111111111", to: accepted.payTo, value: accepted.amount, validAfter: "0", validBefore: "9999999999", nonce } },
  })).toString("base64");
  return { paid: withX402AndInternal(handler, config, s, opts), header };
}
const URL_RISKS = "https://osd.x402jp.com/api/edinet/text/9887?section=risks";

test("text: prices are company's (0.005 USDC, 0.75 JPYC, 11 sats)", () => {
  assert.deepEqual(route.textPrice(), { usdc: "0.005", jpyc: "0.75", sats: 11 });
  assert.equal(x.EDINET_PRICE_UNITS.text, "5000");
  assert.ok(x.PAID_ROUTES.some((r) => r.path.startsWith("/api/edinet/text/{code}") && r.usdc === "0.005" && r.jpyc === "0.75" && r.l402 === "text"));
});

test("text: free answers before any 402 — bad code, bad section, no report, item not in the report", async () => {
  const s = stubs();
  const calls = [];
  const { paid } = await paywall(route.textHandler(textDeps(s)), calls);
  const get = route.textGet(paid, textDeps(s));
  assert.equal((await get(new NextRequest("https://osd.x402jp.com/api/edinet/text/98"))).status, 400);
  assert.equal((await get(new NextRequest("https://osd.x402jp.com/api/edinet/text/9887?section=summary"))).status, 400);
  assert.equal((await get(new NextRequest("https://osd.x402jp.com/api/edinet/text/9887?section=mdna"))).status, 404, "not in this report");
  const none = route.textGet(paid, textDeps(s, { load: async () => null }));
  assert.equal((await none(new NextRequest(URL_RISKS))).status, 404);
  assert.equal(s.calls.length, 0);
  assert.deepEqual(calls, []);
});

test("text: no model call without payment — the free list and the 402", async () => {
  const s = stubs();
  const calls = [];
  const { paid } = await paywall(route.textHandler(textDeps(s)), calls);
  const get = route.textGet(paid, textDeps(s));
  const list = await get(new NextRequest("https://osd.x402jp.com/api/edinet/text/9887"));
  assert.equal(list.status, 200);
  const body = await list.json();
  const risks = body.sections.find((x) => x.section === "risks");
  assert.equal(risks.english_kept, false);
  assert.equal(risks.chars, RISKS.length);
  assert.equal(risks.buy, "https://osd.x402jp.com/api/edinet/text/9887?section=risks");
  assert.equal(body.sections.find((x) => x.section === "mdna").in_report, false);
  assert.ok(!JSON.stringify(body).includes("牛肉"), "no text in the free list");
  const res = await get(new NextRequest(URL_RISKS));
  assert.equal(res.status, 402);
  assert.equal(s.calls.length, 0, "no model call before payment");
  assert.deepEqual(calls, []);
});

test("text: paid over x402 — verify, then translate, then settle; the body has every field", async () => {
  const s = stubs();
  const calls = [];
  const { paid, header } = await paywall(route.textHandler(textDeps(s)), calls);
  const res = await route.textGet(paid, textDeps(s))(new NextRequest(URL_RISKS, { headers: { "PAYMENT-SIGNATURE": header } }));
  assert.equal(res.status, 200);
  assert.deepEqual(calls, ["verify eip155:137", "settle eip155:137"]);
  const b = await res.json();
  assert.deepEqual(Object.keys(b).sort(), ["chars", "company", "paragraphs", "report", "section", "source", "text", "translated_ratio"]);
  assert.equal(b.translated_ratio, 1);
  assert.equal(b.paragraphs.length, 5);
  assert.equal(b.paragraphs[4].ja, "区分\t2025年3月期\t2026年3月期\n売上高\t1,100\t1,234");
  assert.match(b.text, /^# MATSUYA FOODS HOLDINGS CO\.,LTD\. \(9887\) — Business risks/);
  assert.match(b.text, /period ended 2026-03-31, filed 2026-06-26/);
  assert.equal(b.source.element_id, "jpcrp_cor:BusinessRisksTextBlock");
  assert.equal(b.source.doc_id, "S100TEST");
  assert.equal(b.source.translation, tr.TRANSLATION_NOTE);
  assert.match(b.source.attribution, /PDL1\.0/);
  // The English is kept: the free list now says so.
  const list = await (await route.textGet(paid, textDeps(s))(new NextRequest("https://osd.x402jp.com/api/edinet/text/9887"))).json();
  assert.equal(list.sections.find((x) => x.section === "risks").english_kept, true);
});

test("text: translation that does not finish in time → 503, not settled; what was done is kept for the next request", async () => {
  const s = stubs({ delayMs: 60 });
  const calls = [];
  const { paid, header } = await paywall(route.textHandler(textDeps(s, { budgetMs: 10 })), calls);
  const res = await route.textGet(paid, textDeps(s))(new NextRequest(URL_RISKS, { headers: { "PAYMENT-SIGNATURE": header } }));
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "translation_incomplete");
  assert.deepEqual(calls, ["verify eip155:137"], "not settled: nothing charged");
  await new Promise((r) => setTimeout(r, 150));
  const kept = await tr.keptParagraphs(at.paragraphsOf(RISKS), s.deps);
  assert.equal(kept.ratio, 1, "finished after the response and kept");
});

test("text: a model that fails → 503, not settled", async () => {
  const s = stubs({ failAll: true });
  const calls = [];
  const { paid, header } = await paywall(route.textHandler(textDeps(s)), calls);
  const res = await route.textGet(paid, textDeps(s))(new NextRequest(URL_RISKS, { headers: { "PAYMENT-SIGNATURE": header } }));
  assert.equal(res.status, 503);
  assert.deepEqual(calls, ["verify eip155:137"]);
  assert.equal(s.kv.size, 0, "a failure is not kept");
});

test("text: monthly cap reached → refused free before any 402; a kept item still sells", async () => {
  const s = stubs({ spent: tr.MONTHLY_CAP_MICRO_USD });
  const calls = [];
  const { paid, header } = await paywall(route.textHandler(textDeps(s)), calls);
  const get = route.textGet(paid, textDeps(s));
  const res = await get(new NextRequest(URL_RISKS));
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "not_accepted_this_month");
  assert.equal(res.headers.get("payment-required"), null, "no 402");
  const paidTry = await get(new NextRequest(URL_RISKS, { headers: { "PAYMENT-SIGNATURE": header } }));
  assert.equal(paidTry.status, 503);
  assert.deepEqual(calls, [], "not even verified");
  assert.equal(s.calls.length, 0);
  // Kept (another buyer earlier this month): sold as usual, with no model call.
  for (const p of at.paragraphsOf(RISKS)) s.kv.set(tr.paragraphKey(p), JSON.stringify({ status: "translated", en: `EN ${p}` }));
  assert.equal((await get(new NextRequest(URL_RISKS))).status, 402);
  const ok = await get(new NextRequest(URL_RISKS, { headers: { "PAYMENT-SIGNATURE": header } }));
  assert.equal(ok.status, 200);
  assert.equal(s.calls.length, 0);
});

const L402 = (store) => ({
  config: () => ({ address: "osd@example.com", secret: Buffer.alloc(32, 7) }),
  priceSats: () => 11,
  fetchInvoice: async () => {
    store.invoices++;
    return { bolt11: "lnbc110n1test", expiresAt: 2_000_000_000, decoded: { paymentHash: "ab".repeat(32), payee: "02" + "11".repeat(32), amountMsat: 11_000 } };
  },
  now: () => 1_800_000_000,
  log: () => undefined,
  store: () => ({ get: async () => null, putIfAbsent: async (_h, r) => r, check: async () => {} }),
  allowChallenge: () => true,
  note: () => undefined,
});

test("text: no L402 invoice before the item's English is kept; once kept, the challenge makes no model call", async () => {
  const s = stubs();
  const ln = { invoices: 0 };
  const calls = [];
  const { paid } = await paywall(route.textHandler(textDeps(s)), calls, { l402: "text", l402Deps: L402(ln) });
  const get = route.textGet(paid, textDeps(s));
  const ask = () => get(new NextRequest(URL_RISKS, { headers: { authorization: "L402" } }));
  const early = await ask();
  assert.equal(early.status, 409);
  assert.equal((await early.json()).error, "lightning_not_yet");
  assert.equal(ln.invoices, 0, "no invoice");
  assert.equal(s.calls.length, 0);
  // 90% kept, one short paragraph not: the challenge is issued, and its probe of the handler calls no model.
  const paras = at.paragraphsOf(RISKS);
  const short = paras.reduce((a, b) => (a.length <= b.length ? a : b));
  for (const p of paras) if (p !== short) s.kv.set(tr.paragraphKey(p), JSON.stringify({ status: "translated", en: `EN ${p}` }));
  assert.ok((await tr.keptParagraphs(paras, s.deps)).ratio >= route.TRANSLATED_MIN);
  const res = await ask();
  assert.equal(res.status, 402);
  assert.equal(ln.invoices, 1);
  assert.equal(s.calls.length, 0, "the probe never calls the model");
});

/** The stub store with the lock and the per-minute counter of the real one. */
function withLocks(s) {
  const counts = new Map();
  s.deps.store.claim = async (k, _ttl, token) => (s.kv.has(k) ? false : (s.kv.set(k, token), true));
  s.deps.store.release = async (k, token) => void (s.kv.get(k) === token && s.kv.delete(k));
  s.deps.store.count = async (k) => {
    const n = (counts.get(k) ?? 0) + 1;
    counts.set(k, n);
    return n;
  };
  return s;
}

test("text: one translation per item at a time — a second paid request meanwhile is 503, not settled", async () => {
  const s = withLocks(stubs({ delayMs: 80 }));
  const calls = [];
  const a = await paywall(route.textHandler(textDeps(s)), calls);
  const b = await paywall(route.textHandler(textDeps(s)), calls);
  const get = (p) => route.textGet(p.paid, textDeps(s))(new NextRequest(URL_RISKS, { headers: { "PAYMENT-SIGNATURE": p.header } }));
  const [first, second] = await Promise.all([get(a), new Promise((r) => setTimeout(r, 20)).then(() => get(b))]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 503);
  assert.match((await second.json()).message, /another request/);
  assert.equal(calls.filter((c) => c.startsWith("settle")).length, 1, "only the delivered one is settled");
  assert.equal(s.calls.length, 1, "translated once");
});

test("text: at most TRANSLATION_STARTS_PER_MINUTE items start translating a minute, across requests", async () => {
  const s = withLocks(stubs());
  const results = [];
  for (let i = 0; i <= tr.TRANSLATION_STARTS_PER_MINUTE; i++) results.push(await tr.translateParagraphs([`段落${i} 本文`], s.deps, { lock: `D:${i}` }));
  assert.deepEqual(results.map((r) => r.status), [...Array(tr.TRANSLATION_STARTS_PER_MINUTE).fill("done"), "busy"]);
  assert.equal(s.calls.length, tr.TRANSLATION_STARTS_PER_MINUTE);
});

test("text: the cap is checked before every call; a spend that cannot be counted, or an API refusal, stops the calls", async () => {
  const paras = Array.from({ length: 20 }, (_, i) => `段落${i} ${"あ".repeat(3900)}`);
  const capped = stubs();
  capped.deps.store.addSpend = async (_m, u) => void (capped.deps.store.spent = async () => tr.MONTHLY_CAP_MICRO_USD + u);
  const one = await tr.translateParagraphs(paras, { ...capped.deps, batch: async (p) => { capped.calls.push(p); await new Promise((r) => setTimeout(r, 5)); return { en: p.map((x) => `EN ${x}`), microUsd: 1 }; } });
  assert.ok(capped.calls.length <= tr.BATCH_CONCURRENCY, `stopped once the cap was reached: at most the calls already running (${capped.calls.length})`);
  assert.ok(one.ratio < 1);
  const uncounted = stubs();
  uncounted.deps.store.addSpend = async () => { throw new Error("upstash 500"); };
  await tr.translateParagraphs(paras, { ...uncounted.deps, batch: async (p) => { uncounted.calls.push(p); await new Promise((r) => setTimeout(r, 5)); return { en: p.map((x) => `EN ${x}`), microUsd: 1 }; } });
  assert.ok(uncounted.calls.length <= tr.BATCH_CONCURRENCY && uncounted.calls.length < paras.length + 1);
  const refused = stubs({ failAll: true });
  await tr.translateParagraphs(paras, refused.deps);
  assert.ok(refused.calls.length <= tr.BATCH_CONCURRENCY, "no paragraph-by-paragraph retries after an API refusal");
});

test("text: an x402 payment beside an L402 Authorization is refused free (a fake one cannot turn L402's probe into a model call)", async () => {
  const s = stubs();
  const calls = [];
  const { paid, header } = await paywall(route.textHandler(textDeps(s)), calls);
  for (const auth of ["L402", "LSAT", `L402 ${"A".repeat(20)}:${"ab".repeat(32)}`]) {
    const res = await route.textGet(paid, textDeps(s))(new NextRequest(URL_RISKS, { headers: { "X-PAYMENT": header, authorization: auth } }));
    assert.equal(res.status, 400, auth);
    assert.equal((await res.json()).error, "two_payment_methods");
  }
  assert.equal(s.calls.length, 0);
  assert.deepEqual(calls, []);
});

test("text: a Lightning credential skips the free gates only while L402 is offered", async () => {
  const s = stubs({ spent: tr.MONTHLY_CAP_MICRO_USD });
  const { paid } = await paywall(route.textHandler(textDeps(s)), []);
  const cred = { authorization: `L402 ${"A".repeat(20)}:${"ab".repeat(32)}` };
  const off = await route.textGet(paid, textDeps(s, { l402Offered: () => false }))(new NextRequest(URL_RISKS, { headers: cred }));
  assert.equal(off.status, 503, "L402 off: the cap's free refusal, not a 402");
  assert.equal((await off.json()).error, "not_accepted_this_month");
});

test("text: free reads are limited per client", async () => {
  const s = stubs();
  const { paid } = await paywall(route.textHandler(textDeps(s)), []);
  const get = route.textGet(paid, textDeps(s, { allowFree: () => false }));
  assert.equal((await get(new NextRequest("https://osd.x402jp.com/api/edinet/text/9887"))).status, 429);
  // A payment header does not lift the limit on the list.
  assert.equal((await get(new NextRequest("https://osd.x402jp.com/api/edinet/text/9887", { headers: { "X-PAYMENT": "junk" } }))).status, 429);
  const paying = route.textGet(paid, textDeps(s, { allowPaying: () => false }));
  assert.equal((await paying(new NextRequest(URL_RISKS, { headers: { "X-PAYMENT": "junk" } }))).status, 429, "payment headers have their own limit");
});
