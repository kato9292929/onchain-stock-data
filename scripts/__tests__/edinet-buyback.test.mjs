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

test("buyback: several resolution dates, 取得期間, （上限） caps, by tender offer", async () => {
  const { acquisitions } = await import("../../lib/edinet-buyback.ts");
  const text = [
    "2026年６月30日現在",
    "取締役会(2025年６月３日、2026年１月14日および2026年３月30日)での決議状況 取得期間(2026年３月31日〜2026年６月30日)\t1,192,331,020（上限）\t4,341,277,243,820（上限）",
    "報告月末現在の累計取得自己株式\t1,192,330,962\t3,656,879,060,454",
    "自己株式取得の進捗状況(％)\t99.99%\t84.24%",
    "(注) …当社普通株式の以下の概要の公開買付けによる取得を決議し…",
  ].join("\n");
  const [r] = acquisitions(text, "board");
  assert.equal(r.resolved_on, "2025-06-03");
  assert.deepEqual(r.resolutions, ["2025-06-03", "2026-01-14", "2026-03-30"]);
  assert.deepEqual(r.period, { start: "2026-03-31", end: "2026-06-30" });
  assert.deepEqual(r.cap, { shares: "1192331020", jpy: "4341277243820" });
  assert.equal(r.by_tender_offer, true);
});

test("buybacks: a cap raised by a later board meeting stays one buyback (Toyota 7203, 2026-08-04 and 2026-11-05)", async () => {
  const { buybackRows } = await import("../../lib/edinet-buyback.ts");
  const { buybacksText } = await import("../../lib/edinet-text.ts");
  const res = (as_of, cap, month, cumulative, progress, extra = {}) => ({
    as_of, resolved_by: "board", resolved_on: "2026-08-04", period: { start: "2026-08-05", end: "2027-08-04" }, cap, month, cumulative, progress_pct: progress, ...extra,
  });
  const old = { shares: "500000000", jpy: "1000000000000" };
  const raised = { shares: "610000000", jpy: "1300000000000" };
  const rep = (r) => ({ resolutions: [r], issued_shares: "14594987460", treasury_shares: "2857384091" });
  const rows = buybackRows([
    { doc_id: "A", submitted: "2026-09-11", rep: rep(res("2026-08-31", old, { shares: "28211700", jpy: "86494175900" }, { shares: "28211700", jpy: "86494175900" }, { shares: "5.64", jpy: "8.65" })) },
    { doc_id: "B", submitted: "2026-11-13", rep: rep(res("2026-10-31", old, { shares: "45167100", jpy: "134999601650" }, { shares: "108933600", jpy: "329999973850" }, { shares: "21.79", jpy: "33.00" })) },
    { doc_id: "C", submitted: "2026-12-11", rep: rep(res("2026-11-30", raised, { shares: null, jpy: null }, { shares: "108933600", jpy: "329999973850" }, { shares: "17.86", jpy: "25.38" }, { resolutions: ["2026-08-04", "2026-11-05"], by_tender_offer: true })) },
  ]);
  assert.equal(rows.length, 1);
  const [r] = rows;
  assert.deepEqual(r.cap, raised);
  assert.deepEqual(r.cap_history, [{ shares: "500000000", jpy: "1000000000000", last_reported: "2026-10-31" }]);
  assert.deepEqual(Object.keys(r.months), ["2026-08", "2026-10", "2026-11"]);
  assert.deepEqual(r.cumulative, { as_of: "2026-11-30", shares: "108933600", jpy: "329999973850" });
  assert.equal(r.cap_pct_of_issued.value, "4.18");
  assert.equal(r.latest_doc_id, "C");
  assert.deepEqual(r.resolutions, ["2026-08-04", "2026-11-05"]);
  const text = buybacksText({ company: { code: "7203", name_en: "TOYOTA MOTOR CORPORATION", name_ja: null }, buybacks: rows });
  assert.match(text, /1 resolution\./);
  assert.match(text, /earlier cap: 500,000,000 shares \/ JPY 1,000,000,000,000 \(last reported 2026-10-31\)/);
});

test("buybacks: two rows of one report with the same date stay two", async () => {
  const { buybackRows } = await import("../../lib/edinet-buyback.ts");
  const mk = (start, shares) => ({ as_of: "2026-11-30", resolved_by: "board", resolved_on: "2026-05-01", period: { start, end: null }, cap: { shares, jpy: "1" }, month: { shares: null, jpy: null }, cumulative: { shares: "1", jpy: "1" }, progress_pct: { shares: null, jpy: null } });
  const rows = buybackRows([{ doc_id: "A", submitted: "2026-12-10", rep: { resolutions: [mk("2026-05-02", "10"), mk("2026-09-01", "20")], issued_shares: "100", treasury_shares: "0" } }]);
  assert.equal(rows.length, 2);
});
