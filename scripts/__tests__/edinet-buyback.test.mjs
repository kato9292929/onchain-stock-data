import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { readReport, capPct } = await import("../../lib/edinet-buyback.ts");
// Reports as read in production (2026-12-05): House of Rose 7506, Resona 8308, NTT 9432.
const FIX = JSON.parse(readFileSync("scripts/__tests__/fixtures/edinet-buyback-reports.json", "utf8"));

test("buyback: Resona's November report, read from its fixed rows", () => {
  const r = readReport(FIX.buybacks_8308[0].sections);
  assert.equal(r.resolutions.length, 1);
  assert.deepEqual(r.resolutions[0], {
    as_of: "2026-11-30", resolved_by: "board", resolved_on: "2026-07-31", period: { start: "2026-08-03", end: "2027-01-31" },
    cap: { shares: "30000000", jpy: "50000000000" }, month: { shares: "5138500", jpy: "10822421500" },
    cumulative: { shares: "18893500", jpy: "43505280150" }, progress_pct: { shares: "62.97", jpy: "87.01" },
  });
  assert.equal(r.issued_shares, "2307136666");
  assert.equal(r.treasury_shares, "80068551");
  assert.deepEqual(capPct("30000000", "2307136666"), { value: "1.30", computed: true, formula: "cap shares / issued shares × 100 (issued shares of the latest report)" });
});

test("buyback: NTT (percent signs) and House of Rose (one purchase)", () => {
  const n = readReport(FIX.buybacks_9432[0].sections).resolutions[0];
  assert.deepEqual([n.resolved_on, n.cap.shares, n.month.shares, n.cumulative.jpy, n.progress_pct.shares], ["2026-05-08", "1400000000", "149080600", "129805290860", "57.0"]);
  const h = readReport(FIX.buybacks_7506[0].sections);
  assert.deepEqual([h.resolutions[0].resolved_on, h.resolutions[0].cap.jpy, h.resolutions[0].month.jpy, h.resolutions[0].progress_pct.jpy, h.issued_shares], ["2026-11-18", "57582000", "53469000", "92.86", "4702430"]);
});

test("buybacks: what was bought before the months shown is the cumulative minus them (Resona, 2026-05-12)", async () => {
  const { earlier } = await import("../../lib/edinet-buyback.ts");
  const months = { "2026-06": { shares: "4692500", jpy: "9920882900" }, "2026-07": { shares: "5427100", jpy: "12413037200" }, "2026-08": { shares: "752900", jpy: "1664689850" } };
  const e = earlier(months, { shares: "16206200", jpy: "34999854400" }).before_months_shown;
  assert.equal(e.before, "2026-06");
  assert.equal(e.shares, "5333700");
  assert.equal(e.jpy, "11001244450");
  assert.deepEqual(earlier(months, { shares: "10872500", jpy: "23998609950" }), {});
});
