import { test } from "node:test";
import assert from "node:assert/strict";

// Tables as the reports' text blocks carry them (rows on lines, cells by tabs), from Resona (8308) originals.
test("esr contents: representative changes", async () => {
  const { representativeChanges, contentsLine } = await import("../../lib/edinet-esr-contents.ts");
  const t = ["（１）代表執行役就任", "氏名（生年月日）\t旧役職\t新役職\t所有株式数\t異動年月日\t摘要", "伊佐 真一郎（1974年1月11日生）\t執行役\t代表執行役副社長\t普通株式 21,200株\t2026年4月1日\t2月27日開催の取締役会において選定"].join("\n");
  const r = representativeChanges(t);
  assert.deepEqual(r.changes[0], { change: "joined", name_ja: "伊佐 真一郎", title_before_ja: "執行役", title_before_en: "Executive Officer", title_after_ja: "代表執行役副社長", title_after_en: "Representative Executive Officer, Executive Vice President", date: "2026-04-01" });
  assert.match(contentsLine(r), /^伊佐 真一郎 becomes Representative Executive Officer, Executive Vice President \(was Executive Officer\) on 2026-04-01$/);
});

test("esr contents: shareholders' meeting, each item with approval", async () => {
  const { meetingResults, contentsLine } = await import("../../lib/edinet-esr-contents.ts");
  const t = ["(1) 株主総会が開催された年月日", "2026年６月24日", "(2) 決議事項の内容", "議案 取締役11名選任の件", "(3) 決議の結果", "議 案\t賛成\t反対\t棄権\t賛成率\t決議結果", "南 昌宏\t14,367,842個\t5,301,812個\t1,923個\t72.85%\t可決", "伊佐 真一郎\t18,020,339個\t1,650,977個\t278個\t91.38%\t可決"].join("\n");
  const r = meetingResults(t);
  assert.equal(r.meeting_date, "2026-06-24");
  assert.equal(r.items.length, 2);
  assert.deepEqual({ ...r.items[0] }, { proposal_ja: "取締役11名選任の件", proposal_en: "Election of 11 directors", item_ja: "南 昌宏", for: "14367842", against: "5301812", abstain: "1923", approval_pct: "72.85", result: "passed" });
  assert.equal(contentsLine(r), "meeting 2026-06-24: 2 items, all passed; lowest approval 72.85% (南 昌宏)");
});

test("esr contents: significant event date and impact", async () => {
  const { significantEvent, contentsLine } = await import("../../lib/edinet-esr-contents.ts");
  const t = ["（１）当該事象の発生年月日", "2026年５月１日(取締役会決議日)", "（２）当該事象の内容", "当社は、資本業務提携契約を締結しました。", "（３）当該事象の損益に与える影響額", "2027年３月期の個別決算において、関係会社株式売却益約400億円を特別利益として計上する見込みです。"].join("\n");
  const r = significantEvent(t);
  assert.equal(r.date, "2026-05-01");
  assert.equal(r.impact.jpy, "40000000000");
  assert.equal(r.impact.approximate, true);
  assert.equal(r.impact.kind, "extraordinary income");
  assert.equal(contentsLine(r), "occurred 2026-05-01; impact about JPY 40,000,000,000 (extraordinary income)");
});

test("esr contents: major shareholder change", async () => {
  const { holderChange, contentsLine } = await import("../../lib/edinet-esr-contents.ts");
  const t = ["(1) 当該異動に係る主要株主の名称", "株式会社ABC", "(2) 当該異動の前後における当該主要株主の所有議決権の数及び総株主等の議決権に対する割合", "\t所有議決権の数\t総株主等の議決権に対する割合", "異動前\t100,000個\t9.50%", "異動後\t120,000個\t11.40%", "(3) 当該異動の年月日", "2026年７月１日"].join("\n");
  const r = holderChange(t);
  assert.deepEqual(r, { name_ja: "株式会社ABC", ratio_before_pct: "9.50", ratio_after_pct: "11.40", date: "2026-07-01" });
  assert.equal(contentsLine(r), "株式会社ABC: 9.50% → 11.40% of voting rights on 2026-07-01");
});

test("esr contents: names spaced for alignment are closed up", async () => {
  const { personName } = await import("../../lib/edinet-esr-contents.ts");
  assert.equal(personName("伊 佐 真一郎"), "伊佐真一郎");
  assert.equal(personName("岩 舘 伸 樹"), "岩舘伸樹");
  assert.equal(personName("南 昌宏"), "南 昌宏");
});
