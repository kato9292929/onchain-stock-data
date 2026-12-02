import { test } from "node:test";
import assert from "node:assert/strict";

const { englishFor, withEnglish, costMicroUsd, MONTHLY_CAP_MICRO_USD, MAX_TEXTS_PER_CALL } = await import("../../lib/edinet-translate.ts");

// No model is called here: the store and the call are stubs.
function deps({ spent = 0, fail = false, wrongCount = false } = {}) {
  const kv = new Map();
  const calls = [];
  let spend = spent;
  return {
    kv, calls, spend: () => spend,
    d: {
      store: {
        getMany: async (ks) => ks.map((k) => kv.get(k) ?? null),
        setMany: async (es) => es.forEach(([k, v]) => kv.set(k, v)),
        spent: async () => spend,
        addSpend: async (_m, u) => { spend += u; },
      },
      translate: async (texts) => {
        calls.push(texts);
        if (fail) throw new Error("api down");
        return { out: wrongCount ? texts.slice(1).map((t) => `EN:${t}`) : texts.map((t) => `EN:${t}`), microUsd: 120 };
      },
      now: () => new Date("2026-12-02T00:00:00Z"),
    },
  };
}

test("english: each text is translated once and reused; 'none' is None without a call; null stays null", async () => {
  const s = deps();
  const a = await englishFor(["純投資", "該当事項なし。", null, "純投資", "上記（２）保有目的に記載のとおり。"], s.d);
  assert.deepEqual(a, ["EN:純投資", "None", null, "EN:純投資", "EN:上記（２）保有目的に記載のとおり。"]);
  assert.deepEqual(s.calls, [["純投資", "上記（２）保有目的に記載のとおり。"]], "one call, duplicates once, a pointer to the purpose is translated");
  assert.equal(s.spend(), 120, "the call's real cost is counted");
  const b = await englishFor(["純投資"], s.d);
  assert.deepEqual(b, ["EN:純投資"]);
  assert.equal(s.calls.length, 1, "reused, no second call");
});

test("english: over the monthly cap, without a store, on failure or a wrong count — null, data unaffected", async () => {
  const capped = deps({ spent: MONTHLY_CAP_MICRO_USD });
  assert.deepEqual(await englishFor(["経営参加"], capped.d), [null]);
  assert.equal(capped.calls.length, 0, "no call over the cap");
  const noStore = deps();
  assert.deepEqual(await englishFor(["経営参加"], { ...noStore.d, store: null }), [null]);
  assert.equal(noStore.calls.length, 0, "no store, no call (nothing could be reused)");
  assert.deepEqual(await englishFor(["経営参加"], deps({ fail: true }).d), [null]);
  const wrong = deps({ wrongCount: true });
  assert.deepEqual(await englishFor(["A", "B"], wrong.d), [null, null], "a translation is never paired with the wrong passage");
  assert.equal(wrong.kv.size, 0, "nothing kept");
});

test("english: at most MAX_TEXTS_PER_CALL new texts per call", async () => {
  const s = deps();
  const texts = Array.from({ length: MAX_TEXTS_PER_CALL + 5 }, (_, i) => `目的${i}`);
  const out = await englishFor(texts, s.d);
  assert.equal(s.calls[0].length, MAX_TEXTS_PER_CALL);
  assert.equal(out.filter((x) => x == null).length, 5);
});

test("english: holders get purpose_en / important_proposal_en beside the originals, unchanged", async () => {
  const s = deps();
  const { groups: [[h]] } = await withEnglish([[{ name: "Oasis", purpose: "重要提案行為等を行うこと", important_proposal: "該当事項なし" }]], s.d);
  assert.equal(h.purpose, "重要提案行為等を行うこと", "the filed Japanese is kept");
  assert.equal(h.purpose_en, "EN:重要提案行為等を行うこと");
  assert.equal(h.important_proposal_en, "None");
});

test("english: the cost of a call from its usage (Haiku 5.5)", () => {
  // 10,000 in × $0.10/M + 7,500 out × $0.50/M = $0.001 + $0.00375 = 4,750 micro-dollars.
  assert.equal(costMicroUsd({ input_tokens: 10_000, output_tokens: 7_500 }), 4750);
});

test("english: why it is missing is said (en_status)", async () => {
  const { englishWithStatus } = await import("../../lib/edinet-translate.ts");
  assert.equal((await englishWithStatus(["経営参加"], { ...deps().d, store: null })).status, "no_store");
  assert.equal((await englishWithStatus(["経営参加"], { ...deps().d, translate: null })).status, "no_key");
  assert.equal((await englishWithStatus(["経営参加"], deps({ spent: MONTHLY_CAP_MICRO_USD }).d)).status, "monthly_cap");
  assert.equal((await englishWithStatus(["経営参加"], deps({ fail: true }).d)).status, "error:Error");
  assert.equal((await englishWithStatus(["経営参加"], deps().d)).status, "ok");
});
