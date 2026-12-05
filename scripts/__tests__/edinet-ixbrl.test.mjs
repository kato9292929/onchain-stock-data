import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { parseIxbrl, ixValue } = await import("../../lib/edinet-ixbrl.ts");
const { labelMatches, periodMatches, tableScope, verifySeries } = await import("../../lib/edinet-verify.ts");
const { parseLabEn } = await import("../../lib/edinet.ts");

// 主要な経営指標等の推移 of the FSA 2026 sample 有価証券報告書 (IFRS filer), as filed in inline XBRL.
const HTML = readFileSync("scripts/__tests__/fixtures/fsa-asr-ifrs-2026-summary-ixbrl.htm", "utf8");
const FACTS = parseIxbrl(HTML, "0101010_honbun");

test("ixbrl: a tag's value is display × 10^scale with its sign", () => {
  assert.equal(ixValue("231,282", 6, null), "231282000000");
  assert.equal(ixValue("50.7", -2, null), "0.507");
  assert.equal(ixValue("11,364", 6, "-"), "-11364000000");
  assert.equal(ixValue("－", 0, null), null);
});

test("ixbrl: each number with the row and column headings of its cell and the section above its table", () => {
  const f = FACTS.find((x) => x.name === "jpcrp_cor:NetSalesSummaryOfBusinessResults" && x.contextRef === "CurrentYearDuration_NonConsolidatedMember");
  assert.equal(f.value, "210346000000");
  assert.match(f.row_heading, /売上高/);
  assert.match(f.column_heading, /令和8年3月/);
  assert.equal(tableScope(f.preceding), "non_consolidated");
  const c = FACTS.find((x) => x.name === "jpcrp_cor:RevenueIFRSSummaryOfBusinessResults" && x.contextRef === "CurrentYearDuration");
  assert.match(c.row_heading, /売上収益/);
  assert.equal(tableScope(c.preceding), "consolidated");
});

test("ixbrl: periods in 西暦 or 和暦, labels by their words", () => {
  assert.ok(periodMatches("2026-03-31", "第108期 令和8年3月"));
  assert.ok(periodMatches("2026-03-31", "2026年３月"));
  assert.ok(periodMatches("2026-03-31", "2025年度 (自 2025年4月1日 至 2026年3月31日)"));
  assert.ok(!periodMatches("2025-03-31", "第108期 令和8年3月"));
  assert.ok(labelMatches("税引前利益又は税引前損失（△）", "税引前利益 (百万円)"));
  assert.ok(labelMatches("１株当たり中間配当額", "(うち1株当たり中間配当額) (円)"));
  assert.ok(!labelMatches("売上高", "総資産額 (百万円)"));
});

test("ixbrl: a value is ok only in its own row, period and scope", () => {
  const series = [
    { element_id: "jpcrp_cor:NetSalesSummaryOfBusinessResults", label_ja: "売上高", scope: "non_consolidated", unit: "円", unit_id: "JPY",
      values: [{ period: "当期", context_id: "CurrentYearDuration_NonConsolidatedMember", period_end: "2026-03-31", value: "210346000000" }] },
    // Labelled 連結 but the tag is the 提出会社 table's: caught.
    { element_id: "jpcrp_cor:NetSalesSummaryOfBusinessResults", label_ja: "売上高", scope: "consolidated", unit: "円", unit_id: "JPY",
      values: [{ period: "当期", context_id: "CurrentYearDuration_NonConsolidatedMember", period_end: "2026-03-31", value: "210346000000" }] },
    // The wrong year for the context: caught.
    { element_id: "jpcrp_cor:NetSalesSummaryOfBusinessResults", label_ja: "売上高", scope: "non_consolidated", unit: "円", unit_id: "JPY",
      values: [{ period: "前期", context_id: "CurrentYearDuration_NonConsolidatedMember", period_end: "2025-03-31", value: "210346000000" }] },
  ];
  const r = verifySeries(series, FACTS);
  assert.deepEqual(r.map((x) => [x.ok, x.scope_ok, x.period_ok]), [[true, true, true], [false, false, true], [false, true, false]]);
});

test("labels: a filer's own English labels from its _lab-en.xml", () => {
  const m = parseLabEn(readFileSync("scripts/__tests__/fixtures/fsa-asr-ifrs-2026-lab-en.xml", "utf8"));
  assert.equal(m.get("jpcrp030000-asr_X99002-000:ReserveForBMember"), "Reserve for B");
  assert.equal(m.get("jpcrp030000-asr_X99002-000:ProvisionOfReserveForB"), "Provision of reserve for B");
});

test("financials: only what the pages confirm is returned, worded as the report words it", async () => {
  const { placeOnPage } = await import("../../lib/edinet-verify.ts");
  const series = [
    { element_id: "jpcrp_cor:NetSalesSummaryOfBusinessResults", label_ja: "売上高、経営指標等", scope: "non_consolidated", unit: "円", unit_id: "JPY",
      values: [
        { period: "当期", context_id: "CurrentYearDuration_NonConsolidatedMember", period_end: "2026-03-31", value: "210346000000" },
        // The CSV says another value than the page: not returned.
        { period: "前期", context_id: "Prior1YearDuration_NonConsolidatedMember", period_end: "2025-03-31", value: "1" },
      ] },
    // No such tag on the pages: not returned.
    { element_id: "jpcrp_cor:DepositsSummaryOfBusinessResults", label_ja: "預金残高", scope: "consolidated", unit: "円", unit_id: "JPY",
      values: [{ period: "当期", context_id: "CurrentYearInstant", period_end: "2026-03-31", value: "5" }] },
  ];
  const r = placeOnPage(series, FACTS);
  assert.equal(r.series.length, 1);
  assert.match(r.series[0].label_ja, /^売上高/, "the row heading as on the page");
  assert.deepEqual(r.series[0].values.map((v) => [v.period_end, v.value]), [["2026-03-31", "210346000000"]]);
  assert.match(r.series[0].values[0].period_heading, /令和8年3月/);
  assert.deepEqual(r.not_verified.map((x) => [x.element_id.split(":")[1], x.reason]), [
    ["NetSalesSummaryOfBusinessResults", ["value differs from the page"]],
    ["DepositsSummaryOfBusinessResults", ["no tag on the report's pages"]],
  ]);
});

test("ixbrl: 円銭 amounts, IFRS 移行日 columns (seen in production on 4063, 4385, 8766)", () => {
  assert.equal(ixValue("1,601円45銭", 0, null, "ixt-jpn:numunitdecimal"), "1601.45");
  assert.equal(ixValue("240円76銭", 0, null, "ixt:numunitdecimal"), "240.76");
  assert.ok(periodMatches("2024-03-31", "国際財務報告基準 移行日 2024年 4月1日"));
  assert.ok(periodMatches("2022-06-30", "国際会計基準 移行日 2022年7月1日"));
  assert.ok(!periodMatches("2024-03-31", "国際財務報告基準 第2期 2025年3月"));
});

test("financials layout: one row per item and scope, FY columns, the value as the table shows it with its unit", async () => {
  const { chatRows, sourceRows, sourceColumns, fyLabel, unitLabel } = await import("../../lib/edinet-financials-layout.ts");
  assert.equal(fyLabel("2026-03-31"), "FY2026/3");
  assert.equal(fyLabel("2025-12-31"), "FY2025/12");
  assert.equal(unitLabel("JPY", 6, "x"), "JPY mn (百万円)");
  assert.equal(unitLabel("pure", -2, "x"), "% (％)");
  assert.equal(unitLabel("pure", 0, "jpcrp_cor:PriceEarningsRatioSummaryOfBusinessResults"), "times (倍)");
  const series = [{
    element_id: "jpcrp_cor:CashFlowsFromUsedInInvestingActivitiesIFRSSummaryOfBusinessResults", label_ja: "投資活動による キャッシュ・フロー (百万円)", label_en: "Cash flows from (used in) investing activities",
    scope: "consolidated", unit: "円", unit_id: "JPY",
    values: [
      { period: "前期", context_id: "Prior1YearDuration", period_end: "2025-03-31", value: "-4189736000000", period_heading: "第121期 2025年3月", display: "4,189,736", scale: 6, unit_ref: "JPY", sign: "-" },
      { period: "当期", context_id: "CurrentYearDuration", period_end: "2026-03-31", value: "-1520307000000", period_heading: "第122期 2026年3月", display: "1,520,307", scale: 6, unit_ref: "JPY", sign: "-" },
    ],
  }];
  const [row] = chatRows(series);
  assert.deepEqual(row, {
    item: "Cash flows from (used in) investing activities", item_ja: "投資活動による キャッシュ・フロー (百万円)", scope: "Consolidated", unit: "JPY mn (百万円)",
    values: { "FY2025/3": "-4,189,736", "FY2026/3": "-1,520,307" }, values_raw: { "FY2025/3": "-4189736000000", "FY2026/3": "-1520307000000" },
  });
  assert.ok(!("element_id" in row), "ids stay out of the rows");
  assert.equal(sourceRows(series)[0].contexts["FY2026/3"], "CurrentYearDuration");
  assert.deepEqual(sourceColumns(series)["FY2026/3"], { period_end: "2026-03-31", column_heading: ["第122期 2026年3月"] });
});

test("ixbrl text: a text block continued elsewhere (ix:continuation, chained) is read whole", async () => {
  const { parseIxText } = await import("../../lib/edinet-ixbrl.ts");
  const html = `<ix:nonNumeric name="a:OpinionTextBlock" contextRef="C" continuedAt="c1"><p>当社は、</p></ix:nonNumeric>
    <p>page break</p><ix:continuation id="c1" continuedAt="c2"><p>本公開買付けに賛同する旨の意見を表明し、</p></ix:continuation>
    <ix:continuation id="c2"><p>応募を推奨する旨を決議しました。</p></ix:continuation>`;
  const [t] = parseIxText(html);
  assert.equal(t.text, "当社は、\n本公開買付けに賛同する旨の意見を表明し、\n応募を推奨する旨を決議しました。");
});
