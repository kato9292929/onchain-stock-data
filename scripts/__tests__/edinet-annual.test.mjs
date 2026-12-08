import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { contextEnds, contextScope, readAnnual, findLatestAnnualReport } = await import("../../lib/edinet-annual.ts");
const { reshape } = await import("../../lib/edinet.ts");
const elements = JSON.parse(readFileSync("lib/edinet-summary-elements.json", "utf8"));

// Contexts and facts cut from the FSA 2026 sample 有価証券報告書 (J-GAAP).
const FSA = readFileSync("scripts/__tests__/fixtures/fsa-asr-jgaap-2026-contexts.xbrl", "utf8");

// Rows in the type=5 CSV's columns (要素ID, 項目名, コンテキストID, 相対年度, 連結・個別, 期間・時点, ユニットID, 単位, 値),
// with the FSA sample's values. 「連結・個別」 is その他 on these rows in real CSVs, so scope comes from the context.
const row = (elementId, itemName, contextId, relYear, value, unit = "円", unitId = "JPY") => ({
  elementId, element: elementId.split(":")[1], itemName, contextId, relYear, consolidated: "その他", periodType: "期間", unit, unitId, value,
});

test("financials: the element set is the taxonomy's own 主要な経営指標等の推移, with its English labels", () => {
  const ids = elements.summary_of_business_results.map((e) => e.element_id);
  assert.ok(ids.includes("jpcrp_cor:NetSalesSummaryOfBusinessResults"));
  assert.ok(ids.includes("jpcrp_cor:RevenueIFRSSummaryOfBusinessResults"));
  assert.ok(ids.includes("jpcrp_cor:OperatingIncomeLossUSGAAPSummaryOfBusinessResults"));
  assert.ok(ids.includes("jpcrp_cor:DepositsSummaryOfBusinessResults"), "bank items too");
  assert.equal(elements.summary_of_business_results.find((e) => e.element_id === "jpcrp_cor:NetSalesSummaryOfBusinessResults").label_en, "Net sales");
  assert.deepEqual(elements.operating_income.map((e) => e.element_id), ["jppfs_cor:OperatingIncome", "jpigp_cor:OperatingProfitLossIFRS"]);
});

test("financials: period ends come from the report's own contexts; scope from the context id", () => {
  const ends = contextEnds(FSA);
  assert.equal(ends.get("CurrentYearDuration"), "2026-03-31");
  assert.equal(ends.get("Prior4YearDuration"), "2022-03-31");
  assert.equal(ends.get("Prior1YearInstant_NonConsolidatedMember"), "2025-03-31");
  assert.deepEqual(contextScope("Prior2YearDuration"), { base: "Prior2Year", scope: "consolidated" });
  assert.deepEqual(contextScope("CurrentYearInstant_NonConsolidatedMember"), { base: "CurrentYear", scope: "non_consolidated" });
  assert.equal(contextScope("CurrentYearDuration_TransportationReportableSegmentMember"), null, "segments are not the table");
});

test("financials: values as filed, consolidated and parent-only kept apart, text and other axes left out", () => {
  const ends = contextEnds(FSA);
  const rows = [
    row("jpdei_cor:AccountingStandardsDEI", "会計基準、DEI", "FilingDateInstant", "提出日時点", "Japan GAAP", "", ""),
    row("jpdei_cor:CurrentFiscalYearEndDateDEI", "当事業年度末日、DEI", "FilingDateInstant", "提出日時点", "2026-03-31", "", ""),
    row("jpcrp_cor:NetSalesSummaryOfBusinessResults", "売上高", "CurrentYearDuration", "当期", "323609000000"),
    row("jpcrp_cor:NetSalesSummaryOfBusinessResults", "売上高", "Prior4YearDuration", "四期前", "231282000000"),
    row("jpcrp_cor:NetSalesSummaryOfBusinessResults", "売上高", "CurrentYearDuration_NonConsolidatedMember", "当期", "210346000000"),
    row("jpcrp_cor:EquityToAssetRatioSummaryOfBusinessResults", "自己資本比率", "CurrentYearInstant", "当期末", "0.444", "", "pure"),
    row("jpcrp_cor:NetSalesSummaryOfBusinessResults", "売上高", "CurrentYearDuration_TransportationReportableSegmentMember", "当期", "1"),
    row("jpcrp_cor:PriceEarningsRatioSummaryOfBusinessResults", "株価収益率", "CurrentYearDuration_NonConsolidatedMember", "当期", "－", "", "pure"),
    row("jppfs_cor:OperatingIncome", "営業利益又は営業損失（△）", "CurrentYearDuration", "当期", "12000000000"),
    row("jppfs_cor:OperatingIncome", "営業利益又は営業損失（△）", "Prior1YearDuration", "前期", "11000000000"),
    row("jppfs_cor:OperatingIncome", "営業利益又は営業損失（△）", "Prior2YearDuration", "前々期", "9"),
    row("jpcrp030000-asr_X99001-000:OperatingRevenuesIFRSKeyFinancialData", "営業収益", "CurrentYearDuration", "当期", "48000000000000"),
    row("jpcrp_cor:BusinessRisksTextBlock", "事業等のリスク", "FilingDateInstant", "提出日時点", "<p>…</p>", "", ""),
  ];
  const r = readAnnual(rows, ends);
  assert.equal(r.accounting_standard, "Japan GAAP");
  assert.equal(r.fiscal_year_end, "2026-03-31");
  const sales = r.summary_of_business_results.filter((x) => x.element_id === "jpcrp_cor:NetSalesSummaryOfBusinessResults");
  // One series per element and scope, oldest period first.
  assert.deepEqual(sales.map((x) => [x.scope, x.values.map((v) => [v.period, v.period_end, v.value])]), [
    ["consolidated", [["四期前", "2022-03-31", "231282000000"], ["当期", "2026-03-31", "323609000000"]]],
    ["non_consolidated", [["当期", "2026-03-31", "210346000000"]]],
  ]);
  assert.equal(sales[0].label_en, "Net sales");
  assert.equal(sales[0].unit_id, "JPY");
  const ratio = r.summary_of_business_results.find((x) => x.element_id.endsWith("EquityToAssetRatioSummaryOfBusinessResults"));
  assert.equal(ratio.values[0].value, "0.444", "not converted to %");
  assert.ok(r.not_numeric.includes("jpcrp_cor:PriceEarningsRatioSummaryOfBusinessResults"), "a dash is not a value");
  const ext = r.summary_of_business_results.find((x) => x.extension);
  assert.equal(ext.element_id, "jpcrp030000-asr_X99001-000:OperatingRevenuesIFRSKeyFinancialData");
  assert.equal(ext.label_en, null, "no English for a company's own element");
  assert.deepEqual(r.operating_income.map((x) => [x.label_en, x.values.map((v) => [v.period, v.value])]), [
    ["Operating profit (loss)", [["前期", "11000000000"], ["当期", "12000000000"]]],
  ]);
});

test("financials: the latest 有価証券報告書, or its correction when it has a CSV", async () => {
  const raw = (o) => reshape({ docID: "S1", secCode: "72030", edinetCode: "E02144", filerName: "トヨタ自動車株式会社", docTypeCode: "120", submitDateTime: "2026-06-18 15:00", withdrawalStatus: "0", csvFlag: "1", ...o });
  const lists = {
    "2026-06-18": [raw({})],
    "2026-07-10": [raw({ docID: "S2", docTypeCode: "130", submitDateTime: "2026-07-10 10:00", parentDocID: "S1" })],
    "2026-08-01": [raw({ docID: "S3", docTypeCode: "160", submitDateTime: "2026-08-01 10:00" })],
  };
  const list = async (d) => lists[d] ?? [];
  const f = await findLatestAnnualReport("7203", { now: new Date("2026-12-04T00:00:00Z"), list });
  assert.equal(f.report.doc_id, "S2");
  assert.equal(f.original.doc_id, "S1");
  lists["2026-07-10"][0].csv_flag = false;
  assert.equal((await findLatestAnnualReport("7203", { now: new Date("2026-12-04T00:00:00Z"), list })).report.doc_id, "S1", "a correction without CSV is not used");
  assert.equal(await findLatestAnnualReport("9999", { now: new Date("2026-12-04T00:00:00Z"), list, windowDays: 30 }), null);
});

test("financials: an alphanumeric TSE code (215A) is found by EDINET's 5-character 証券コード (215A0)", async () => {
  const { secCodeFor } = await import("../../lib/edinet.ts");
  assert.equal(secCodeFor("7203"), "72030");
  assert.equal(secCodeFor("215A"), "215A0");
  assert.equal(secCodeFor("593A"), "593A0");
  assert.equal(secCodeFor("215A0"), "215A0", "the 5-character form stays as it is");
  const doc = reshape({ docID: "T1", secCode: "215A0", edinetCode: "E39760", filerName: "株式会社タイミー", docTypeCode: "120", submitDateTime: "2026-01-28 15:00", withdrawalStatus: "0", csvFlag: "1" });
  const list = async (d) => (d === "2026-01-28" ? [doc] : []);
  assert.equal((await findLatestAnnualReport("215A", { now: new Date("2026-12-08T00:00:00Z"), list })).report.doc_id, "T1");
});
