import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { normalize, toMillions } = await import("../../lib/edinet-financials-normalized.ts");
// Toyota's values as confirmed on its 2026 annual report's pages (bought in production 2026-12-05).
const TOYOTA = JSON.parse(readFileSync("scripts/__tests__/fixtures/edinet-financials-7203-placed.json", "utf8"));

test("financials normalized: yen to JPY millions exactly", () => {
  assert.equal(toMillions("50684952000000"), "50684952");
  assert.equal(toMillions("-4189736000000"), "-4189736");
  assert.equal(toMillions("1500000"), "1.5");
  assert.equal(toMillions("12345"), "0.012345");
});

test("financials normalized: Toyota (IFRS) under the common keys", () => {
  const n = normalize(TOYOTA);
  assert.deepEqual(n.periods, ["FY2022/3", "FY2023/3", "FY2024/3", "FY2025/3", "FY2026/3"]);
  assert.equal(n.figures.revenue.values["FY2026/3"], "50684952");
  assert.match(n.mapping.revenue.element_id, /OperatingRevenuesIFRSKeyFinancialData$/);
  assert.equal(n.figures.net_income_parent.values["FY2026/3"], "3848098");
  assert.equal(n.figures.pretax_income.values["FY2026/3"], "5152996");
  assert.equal(n.figures.ordinary_income, null, "IFRS: no ordinary income; the parent-only Japanese GAAP row is not mixed in");
  assert.equal(n.figures.dps.scope, "Parent company");
  assert.match(n.mapping.bps.element_id, /EquityToAssetRatioIFRS/, "IFRS BPS sits under EquityToAssetRatioIFRS in the taxonomy");
  assert.match(n.mapping.equity_ratio.element_id, /RatioOfOwnersEquityToGrossAssetsIFRS/);
  assert.equal(n.ratios.roe.computed, false);
  assert.equal(n.figures.operating_income.values["FY2022/3"], null, "the income statement shows two years");
  // ROA FY2026/3 by hand: 3,848,098 / ((total assets FY2025/3 + FY2026/3) / 2) × 100.
  const ta = n.figures.total_assets.values;
  const roa = (3848098 / ((Number(ta["FY2025/3"]) + Number(ta["FY2026/3"])) / 2)) * 100;
  assert.equal(n.ratios.roa.values["FY2026/3"], (Math.round(roa * 100) / 100).toFixed(2));
  assert.equal(n.ratios.revenue_growth.values["FY2026/3"], (Math.round(((50684952 / 48036704) * 100 - 100) * 100) / 100).toFixed(2));
  assert.equal(n.ratios.revenue_cagr_3y.value, (Math.round((Math.pow(50684952 / 37154298, 1 / 3) - 1) * 10000) / 100).toFixed(2));
});

test("financials normalized: no payout ratio for a year whose dps is on a pre-split share basis", () => {
  // Toyota split 1:5 on 2021-10-01: FY2022/3 dps 148 = interim 120 (pre-split) + year-end 28, eps 205.23 is post-split.
  // The parent's own 148 / 121.98 = 121% against its reported 42.6% flags the year.
  const p = normalize(TOYOTA).ratios.payout_ratio;
  assert.equal(p.values["FY2022/3"], null);
  assert.deepEqual(p.not_computed, ["FY2022/3"]);
  assert.equal(p.values["FY2026/3"], "32.18");
  assert.equal(p.values["FY2023/3"], "33.43");
});

test("financials normalized: the year issued shares jump 1.5x and the years before are flagged (Sony, 2024 split)", async () => {
  const { splitYears } = await import("../../lib/edinet-financials-normalized.ts");
  const fys = ["2022-03-31", "2023-03-31", "2024-03-31", "2025-03-31", "2026-03-31"];
  const labels = ["FY2022/3", "FY2023/3", "FY2024/3", "FY2025/3", "FY2026/3"];
  const row = (id, vals) => ({ element_id: `jpcrp_cor:${id}`, scope: "non_consolidated", values: fys.map((e, i) => ({ period_end: e, value: vals[i] })) });
  const bad = splitYears([row("TotalNumberOfIssuedSharesSummaryOfBusinessResults", ["1261082000", "1261082000", "1261232000", "6149811000", "6149811000"])], fys, labels);
  assert.deepEqual([...bad].sort(), ["FY2022/3", "FY2023/3", "FY2024/3", "FY2025/3"]);
});

test("financials: a holding company's own table heading is the parent scope (Resona)", async () => {
  const { tableScope } = await import("../../lib/edinet-verify.ts");
  assert.equal(tableScope("(2) 当社の当事業年度の前4事業年度及び当事業年度に係る主要な経営指標等の推移"), "non_consolidated");
  assert.equal(tableScope("(1) 当連結会計年度の前4連結会計年度及び当連結会計年度に係る主要な経営指標等の推移"), "consolidated");
});

test("financials mapping: every key's row heading fits it; the IFRS BPS element carries its note", async () => {
  const { normalize, headingFits, mappingEntry } = await import("../../lib/edinet-financials-normalized.ts");
  const n = normalize(TOYOTA.series ?? TOYOTA);
  for (const [k, m] of Object.entries(n.mapping)) if (m) assert.equal(m.heading_mismatch, undefined, `${k}: ${m.row_heading}`);
  assert.equal(n.mapping.bps.element_id, "jpcrp_cor:EquityToAssetRatioIFRSSummaryOfBusinessResults");
  assert.match(n.mapping.bps.element_note, /1株当たり親会社所有者帰属持分/);
  assert.equal(n.mapping.equity_ratio.element_note, undefined);
  // The check catches a row in the wrong key.
  assert.equal(headingFits("equity_ratio", "1株当たり親会社の 所有者に帰属する持分 (円)"), false);
  assert.equal(headingFits("bps", "親会社所有者帰属 持分比率 (%)"), false);
  assert.equal(mappingEntry("equity_ratio", { element_id: "a:B", scope: "consolidated", label_ja: "1株当たり純資産額 (円)" }).heading_mismatch, true);
  assert.equal(headingFits("bps", null), null);
});
