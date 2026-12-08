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
const { latestVersions, reasonCategories } = await import("../../lib/edinet-holders.ts");
const { largeHoldersText } = await import("../../lib/edinet-text.ts");

test("large holders: two reports filed the same day (7203, 2026-05-08) stay two rows, told apart", () => {
  const raw = [
    { doc_id: "S100Y6H1", kind: "change", parent_doc_id: null },
    { doc_id: "S100Y2HY", kind: "change", parent_doc_id: null },
    { doc_id: "S100Y2HX", kind: "change", parent_doc_id: null },
  ];
  assert.equal(latestVersions(raw).length, 3);
  assert.deepEqual(reasonCategories("株券等に関する担保契約等重要な契約の変更"), ["material contract (e.g. collateral) changed"]);
  assert.deepEqual(reasonCategories("株券等保有割合の１％以上の増加、共同保有者の増加"), ["holding up 1 pt or more", "joint holder added"]);
  assert.deepEqual(reasonCategories("単体の株券等保有割合が1％以上減少したこと株券等保有割合が1％以上減少したこと株券等に関する担保契約等重要な契約の変更共同保有者の減少"), [
    "holding down 1 pt or more",
    "joint holder removed",
    "material contract (e.g. collateral) changed",
  ]);
  const row = (o) => ({ filed: "2026-05-08", kind: "change", special_regime: false, holder: { name_en: "TOYOTA INDUSTRIES CORPORATION", name_ja: "株式会社豊田自動織機" }, ratio_pct: 9.13, ratio_previous_pct: 7.55, change_pt: 1.58, joint_holders: [{}, {}], purpose: { categories: [], as_written: null }, important_proposal: false, borrowed_funds: null, read: true, ...o });
  const text = largeHoldersText({
    total: 2,
    filings: [
      row({ obligation_date: "2026-04-27", reason_categories: ["material contract (e.g. collateral) changed"] }),
      row({ obligation_date: "2026-03-30", reason_categories: ["holding up 1 pt or more", "joint holder added"] }),
    ],
  });
  assert.match(text, /obligation date 2026-04-27; reason: material contract/);
  assert.match(text, /obligation date 2026-03-30; reason: holding up 1 pt or more, joint holder added/);
});

test("large holders: a correction replaces the report it corrects; only the newest correction is kept", () => {
  const raw = [
    { doc_id: "C2", kind: "correction", parent_doc_id: "C1" },
    { doc_id: "C1", kind: "correction", parent_doc_id: "A" },
    { doc_id: "B", kind: "change", parent_doc_id: null },
    { doc_id: "A", kind: "change", parent_doc_id: null },
    { doc_id: "D", kind: "correction", parent_doc_id: "OUTSIDE" },
  ];
  const out = latestVersions(raw);
  assert.deepEqual(out.map((f) => [f.doc_id, f.corrects_doc_id ?? null]), [["C2", "A"], ["B", null], ["D", "OUTSIDE"]]);
  const text = largeHoldersText({ total: 3, corrections_merged: 2, filings: [] });
  assert.match(text, /2 superseded versions left out/);
});
