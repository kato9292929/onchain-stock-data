import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { parseLargeHoldingXbrl } = await import("../../lib/edinet.ts");

// The FSA's own 2026 EDINET taxonomy sample of a 大量保有報告書 (jplvh010000),
// from https://www.fsa.go.jp/search/20251111/1h-1_Sample.zip — the instance as published.
const SAMPLE = readFileSync("scripts/__tests__/fixtures/edinet-jplvh010000-fsa-sample-2026.xbrl", "utf8");

test("large holdings: the FSA sample reads as filed — total, each joint holder, purpose", () => {
  const d = parseLargeHoldingXbrl(SAMPLE);
  assert.equal(d.ratio_pct, 5.13, "0.0513 → 5.13%");
  assert.equal(d.shares_held, 1180000);
  assert.equal(d.shares_outstanding, 23000000);
  assert.equal(d.ratio_last_report_pct, null, "an initial report has no previous ratio");
  assert.equal(d.change_pt, null);
  assert.equal(d.base_date, "2026-08-07");
  assert.equal(d.filing_requirement_date, "2026-08-07");
  assert.equal(d.reason, null, "the form's lone dash means not applicable");
  assert.equal(d.issuer_code, "8888");
  assert.deepEqual(
    d.holders.map((h) => [h.name, h.ratio_pct, h.shares_held, h.purpose]),
    [
      ["株式会社Ｊ産業", 4.26, 980000, "政策投資"],
      ["株式会社Ｋ製作所", 0.87, 200000, "政策投資"],
    ],
  );
  assert.equal(d.holders[0].important_proposal, "該当事項はありません。");
});

test("large holdings: a change report gives the previous ratio and the move in points", () => {
  // The same instance with the total's previous-report ratio filled in (as a 変更報告書 files it).
  const change = SAMPLE.replace(
    /(<jplvh_cor:HoldingRatioOfShareCertificatesEtcPerLastReport contextRef="FilingDateInstant")[^>]*\/>/,
    '$1 unitRef="pure" decimals="4">0.0412</jplvh_cor:HoldingRatioOfShareCertificatesEtcPerLastReport>',
  );
  assert.notEqual(change, SAMPLE, "the fixture has the element to fill");
  const d = parseLargeHoldingXbrl(change);
  assert.equal(d.ratio_last_report_pct, 4.12);
  assert.equal(d.change_pt, 1.01);
});

test("large holdings: nothing is inferred from a document without the elements", () => {
  const d = parseLargeHoldingXbrl("<xbrli:xbrl></xbrli:xbrl>");
  assert.equal(d.ratio_pct, null);
  assert.deepEqual(d.holders, []);
});
