import { test } from "node:test";
import assert from "node:assert/strict";

const { commas, buybacksText } = await import("../../lib/edinet-text.ts");

test("edinet text: thousands separators only, value unchanged", () => {
  assert.equal(commas("50684952"), "50,684,952");
  assert.equal(commas("-1520307"), "-1,520,307");
  assert.equal(commas("1904.88"), "1,904.88");
  assert.equal(commas(null), "–");
});

test("edinet text: buyback row as sentences from the JSON values", () => {
  const t = buybacksText({
    company: { code: "7506", name_en: "HOUSE OF ROSE Co.,Ltd.", name_ja: null },
    buybacks: [{
      resolved_by: "board", resolved_on: "2026-11-18", period: { start: "2026-11-19", end: "2026-11-19" },
      cap: { shares: "42000", jpy: "57582000" }, cap_pct_of_issued: { value: "0.89" },
      months: { "2026-11": { shares: "39000", jpy: "53469000" } },
      cumulative: { as_of: "2026-11-30", shares: "39000", jpy: "53469000" }, progress_pct: { shares: "92.86", jpy: "92.86" },
      issued_shares: "4702430", treasury_shares: "39633",
    }],
  });
  assert.match(t, /Board resolution of 2026-11-18: up to 42,000 shares \/ JPY 57,582,000 \(0\.89% of issued shares\)/);
  assert.match(t, /- 2026-11: 39,000 shares, JPY 53,469,000/);
  assert.match(t, /92\.86% of the share cap/);
});
