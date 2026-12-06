import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { parseLargeHoldingXbrl } = await import("../../lib/edinet.ts");
const { purposeCategories } = await import("../../lib/edinet-holders.ts");
const SAMPLE = readFileSync("scripts/__tests__/fixtures/edinet-jplvh010000-fsa-sample-2026.xbrl", "utf8");

test("large holders: a joint report without a total shows the holders' sum, marked computed (#96)", () => {
  const noTotal = SAMPLE.replace(/<jplvh_cor:(HoldingRatioOfShareCertificatesEtc|TotalNumberOfStocksEtcHeld)\s[^>]*contextRef="FilingDateInstant"[^>]*>[^<]*<\/jplvh_cor:\1>/g, "");
  const d = parseLargeHoldingXbrl(noTotal);
  assert.equal(d.ratio_pct, 5.13);
  assert.equal(d.total_computed, true);
  const filed = parseLargeHoldingXbrl(SAMPLE);
  assert.equal(filed.ratio_pct, 5.13);
  assert.equal(filed.total_computed, undefined);
  assert.ok("borrowed_jpy" in filed.holders[0]);
});

test("large holders: purpose in fixed categories", () => {
  assert.deepEqual(purposeCategories("純投資及び状況に応じて重要提案行為等を行うこと"), ["pure investment", "may make important proposals"]);
  assert.deepEqual(purposeCategories("政策投資"), ["strategic (policy) holding"]);
});
