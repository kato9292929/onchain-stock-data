import { test } from "node:test";
import assert from "node:assert/strict";

const { numbersIn, numbersMissing, chunks, translate, MONTHLY_CAP_MICRO_USD } = await import("../../lib/edinet-translate.ts");

// No model is called here: the store and the call are stubs.
function deps({ en = (c) => `EN ${c}`, spent = 0 } = {}) {
  const kv = new Map();
  const calls = [];
  let spend = spent;
  return {
    kv, calls, spend: () => spend,
    d: {
      store: { get: async (k) => kv.get(k) ?? null, set: async (k, v) => kv.set(k, v), spent: async () => spend, addSpend: async (_m, u) => { spend += u; } },
      call: async (c) => { calls.push(c); return { en: en(c), microUsd: 100 }; },
      now: () => new Date("2026-12-05T00:00:00Z"),
    },
  };
}

test("translate: numbers are compared as values (commas, full-width digits, trailing zeros)", () => {
  assert.deepEqual([...numbersIn("取得株数 450,000株、進捗 57.640％、２０２６年11月２日")].sort(), ["11", "2", "2026", "450000", "57.64"]);
  assert.deepEqual(numbersMissing("１株につき、金8,888円", "JPY 8,888 per 1 share"), []);
  assert.deepEqual(numbersMissing("１株につき、金8,888円", "JPY 8,888 per share"), ["1"], "even the 1 of 1株 must be carried over");
  assert.deepEqual(numbersMissing("2026年11月30日に決議", "resolved on 2026-11-30"), []);
  assert.deepEqual(numbersMissing("上限 380,000,000円", "up to JPY 380 million"), ["380000000"], "a converted amount is caught");
});

test("translate: kept once and reused; a translation that loses a number is not returned", async () => {
  const s = deps();
  const a = await translate("S1:Price", "金8,888円", s.d);
  assert.deepEqual(a, { text_en: "EN 金8,888円", status: "translated" });
  await translate("S1:Price", "金8,888円", s.d);
  assert.equal(s.calls.length, 1, "the kept copy is reused");
  const bad = deps({ en: () => "about JPY 9,000" });
  const b = await translate("S2:Price", "金8,888円", bad.d);
  assert.equal(b.text_en, null);
  assert.equal(b.status, "numbers_differ");
  assert.deepEqual(b.missing, ["8888"]);
});

test("translate: no key or store, or over the monthly cap: Japanese only, no call", async () => {
  const s = deps();
  assert.equal((await translate("k", "テキスト", { ...s.d, call: null })).status, "no_api_key");
  assert.equal((await translate("k", "テキスト", { ...s.d, store: null })).status, "no_store");
  const capped = deps({ spent: MONTHLY_CAP_MICRO_USD });
  assert.equal((await translate("k", "テキスト", capped.d)).status, "monthly_cap");
  assert.equal(capped.calls.length, 0);
});

test("translate: long texts in chunks of whole lines; past the deadline the rest finishes after the response", async () => {
  const text = Array.from({ length: 30 }, (_, i) => `行${i} ${"あ".repeat(300)}`).join("\n");
  const parts = chunks(text, 4000);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4000));
  assert.equal(parts.join("\n"), text);
  const s = deps();
  s.d.call = async (c) => { await new Promise((r) => setTimeout(r, 50)); return { en: `EN ${c}`, microUsd: 1 }; };
  const later = [];
  const r = await translate("long", text, s.d, { deadline: Date.now() + 10, background: (w) => later.push(w()) });
  assert.equal(r.status, "pending");
  await Promise.all(later);
  assert.equal((await translate("long", text, s.d)).status, "translated", "kept for the next buyer");
});

test("translate: a failure says which side failed, without the key", async () => {
  const s = deps();
  s.d.call = async () => { throw Object.assign(new Error("400 credit"), { status: 400, error: { error: { type: "invalid_request_error", message: "Your credit balance is too low (sk-ant-api03-abc)" } } }); };
  const r = await translate("doc:S1:x", "本文", s.d);
  assert.equal(r.status, "unavailable");
  assert.match(r.reason, /^model: 400 invalid_request_error Your credit balance is too low/);
  assert.ok(!r.reason.includes("sk-ant-api03"));
  assert.equal(s.kv.size, 0, "a failure is not kept");
  const t = deps();
  t.d.store.get = async () => { throw new Error("upstash 401"); };
  assert.equal((await translate("doc:S1:y", "本文", t.d)).reason, "store: upstash 401");
});

test("translate: month names and the words for 0-12 count as the same values; a kept failure is checked again without a model call", async () => {
  const { numbersMissing: miss } = await import("../../lib/edinet-translate.ts");
  assert.deepEqual(miss("2026年10月31日現在", "As of October 31, 2026"), []);
  assert.deepEqual(miss("2026年8月期", "the fiscal year ended Aug. 2026"), []);
  assert.deepEqual(miss("これら4名の", "these four persons"), []);
  assert.deepEqual(miss("2027年8月期第1四半期", "the first quarter of the fiscal year ending 2027-08"), []);
  assert.deepEqual(miss("2026年10月31日", "As of November 31, 2026"), ["10"], "a wrong month is still caught");
  const s = deps();
  s.kv.set("edinet:tr:v1:k", JSON.stringify({ text_en: null, status: "numbers_differ", missing: ["10"], rejected_en: "As of October 31, 2026" }));
  const r = await translate("k", "2026年10月31日現在", s.d);
  assert.deepEqual(r, { text_en: "As of October 31, 2026", status: "translated" });
  assert.equal(s.calls.length, 0);
  const t = deps({ en: () => "As of November 31, 2026" });
  const bad = await translate("k2", "2026年10月31日現在", t.d);
  assert.equal(bad.status, "numbers_differ");
  assert.ok(!("rejected_en" in bad), "the rejected English is never returned");
  assert.equal(JSON.parse(t.kv.get("edinet:tr:v1:k2")).rejected_en, "As of November 31, 2026");
});
