import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { parseIxText, htmlToText } = await import("../../lib/edinet-ixbrl.ts");
const { labelsOf, ESR_REASONS } = await import("../../lib/edinet-docs.ts");

// 買付け等の期間・価格・予定数 of the FSA 2026 sample 公開買付届出書 (発行者による), as filed in inline XBRL.
const HTML = readFileSync("scripts/__tests__/fixtures/fsa-ton-2026-ixbrl.htm", "utf8");

test("docs: a tagged section as written, its tables as tab-separated lines", () => {
  const t = parseIxText(HTML);
  const price = t.find((x) => x.name === "jptoi_cor:PriceOfPurchaseEtcTextBlock");
  assert.match(price.text, /^（２）【買付け等の価格等】/);
  assert.match(price.text, /\n普通株式\t１株につき、金8,888円\n/);
  const num = t.find((x) => x.name === "jptoi_cor:NumberOfListedShareCertificatesEtcIntendedToPurchaseTextBlock");
  assert.match(num.text, /\n普通株式\t8,888,888（株）\t－（株）\t8,888,888（株）\n/);
  assert.match(t.find((x) => x.name === "jptoi_cor:PeriodOfPurchaseEtcTextBlock").text, /\n公告日\t令和８年88月88日/);
});

test("docs: labels are the taxonomy's, found by the element's local name", () => {
  assert.deepEqual(labelsOf("jptoi_cor:PeriodOfPurchaseEtcTextBlock"), { label_ja: "買付け等の期間", label_en: "Period of purchase, etc." });
  assert.ok(ESR_REASONS.has("ChangesInRepresentativeDirectorsTextBlock"));
  assert.ok(ESR_REASONS.has("ChangesInMajorShareholderTextBlock"));
  assert.ok(!ESR_REASONS.has("ReasonForFilingTextBlock"), "提出理由 is not one of the reasons");
});

test("docs: source line breaks are spaces; <br> and block ends are lines", () => {
  assert.equal(htmlToText("<p>a\n b</p><p>c<br/>d</p>"), "a b\nc\nd");
  assert.equal(htmlToText("<table><tr><td><p>x</p>\n</td><td>y</td></tr></table>"), "x\ty");
});
