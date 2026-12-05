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

test("docs: a company's documents of a kind, newest first; a tender offer also by its subject company", async () => {
  const { companyDocuments } = await import("../../lib/edinet-code-docs-route.ts");
  const { reshape } = await import("../../lib/edinet.ts");
  const names = { byCode: new Map(), byName: new Map(), entries: new Map([["E04236", { name: "ＮＳユナイテッド海運株式会社", name_en: null, code: "9110" }]]) };
  const raw = (o) => reshape({ withdrawalStatus: "0", ...o });
  const lists = {
    "2026-12-01": [
      raw({ docID: "T1", secCode: "91010", docTypeCode: "240", submitDateTime: "2026-12-01 15:00", subjectEdinetCode: "E04236", filerName: "日本郵船株式会社" }),
      raw({ docID: "T2", secCode: "91100", docTypeCode: "290", submitDateTime: "2026-12-01 15:30", filerName: "ＮＳユナイテッド海運株式会社" }),
      raw({ docID: "X1", secCode: "91100", docTypeCode: "180", submitDateTime: "2026-12-01 16:00" }),
    ],
    "2026-11-20": [raw({ docID: "T0", secCode: "91100", docTypeCode: "290", submitDateTime: "2026-11-20 10:00", withdrawalStatus: "1" })],
  };
  const list = async (d) => lists[d] ?? [];
  const tob = ["240", "250", "260", "270", "280", "290", "300", "310", "320"];
  const now = new Date("2026-12-02T00:00:00Z");
  const asSubject = await companyDocuments("9110", { codes: tob, windowDays: 30, asSubject: true, names, now, list });
  assert.deepEqual(asSubject.map((d) => d.doc_id), ["T2", "T1"], "its own opinion report and the offer for its shares; withdrawn and other kinds left out");
  const own = await companyDocuments("9110", { codes: tob, windowDays: 30, asSubject: false, names, now, list });
  assert.deepEqual(own.map((d) => d.doc_id), ["T2"]);
  const offeror = await companyDocuments("9101", { codes: tob, windowDays: 30, asSubject: true, names, now, list });
  assert.deepEqual(offeror.map((d) => d.doc_id), ["T1"]);
});

test("docs: investment trusts' extraordinary reports (府令 030) are left out; long sections page by whole lines", async () => {
  const { companyDocuments, pagesOf, PAGE_CHARS } = await import("../../lib/edinet-code-docs-route.ts");
  const { reshape } = await import("../../lib/edinet.ts");
  const raw = (o) => reshape({ withdrawalStatus: "0", docTypeCode: "180", secCode: "13060", submitDateTime: "2026-12-01 10:00", ...o });
  const lists = { "2026-12-01": [raw({ docID: "F1", ordinanceCode: "030" }), raw({ docID: "C1", ordinanceCode: "010" })] };
  const docs = await companyDocuments("1306", { codes: ["180", "190"], windowDays: 3, excludeFunds: true, names: null, now: new Date("2026-12-02T00:00:00Z"), list: async (d) => lists[d] ?? [] });
  assert.deepEqual(docs.map((d) => d.doc_id), ["C1"]);
  const text = Array.from({ length: 400 }, (_, i) => `第${i}段落 ${"あ".repeat(90)}`).join("\n");
  const pages = pagesOf(text);
  assert.ok(pages.length > 3 && pages.every((p) => p.length <= PAGE_CHARS));
  assert.equal(pages.join("\n"), text, "nothing cut or changed");
});

test("docs: an investment corporation (J-REIT) is found by its TSE code from the fund code list", async () => {
  const { companyDocuments } = await import("../../lib/edinet-code-docs-route.ts");
  const { addFundCodes } = await import("../../lib/edinet-codelist.ts");
  const { reshape } = await import("../../lib/edinet.ts");
  const fund = [
    "ダウンロード実行日,2026年12月05日現在,件数,3件",
    "ファンドコード,証券コード,ファンド名,ファンド名（ヨミ）,特定有価証券区分名,特定期1,特定期2,ＥＤＩＮＥＴコード,発行者名",
    '"G13256","29720","サンケイリアルエステート投資法人","サンケイ","内国投資証券","8月末日","2月末日","E34684","サンケイリアルエステート投資法人"',
    '"G00001","13060","ＴＯＰＩＸ連動型上場投資信託","トピックス","内国投資信託受益証券","7月10日","","E12345","野村アセットマネジメント株式会社"',
  ].join("\n");
  const names = addFundCodes({ byCode: new Map(), byName: new Map(), entries: new Map([["E34684", { name: "サンケイリアルエステート投資法人", name_en: null, code: null }]]) }, fund);
  assert.equal(names.entries.get("E34684").code, "2972");
  assert.equal(names.entries.get("E12345"), undefined, "an ETF's EDINET code is its manager's: not taken");
  const raw = (o) => reshape({ withdrawalStatus: "0", ...o });
  const lists = { "2026-12-01": [raw({ docID: "R1", edinetCode: "E34684", secCode: null, docTypeCode: "300", submitDateTime: "2026-12-01 15:30" })] };
  const docs = await companyDocuments("2972", { codes: ["290", "300"], windowDays: 3, asSubject: true, names, now: new Date("2026-12-02T00:00:00Z"), list: async (d) => lists[d] ?? [] });
  assert.deepEqual(docs.map((d) => d.doc_id), ["R1"]);
});

test("docs: a document's sections are packed into pages in order; a long section is a link and weighs nothing", async () => {
  const { docPages, PAGE_CHARS, INLINE_CHARS } = await import("../../lib/edinet-code-docs-route.ts");
  const sec = (id, n) => ({ element_id: `x:${id}`, label_ja: id, label_en: id, text: "あ".repeat(n) });
  const sections = [sec("a", 3000), sec("b", 4000), sec("long", INLINE_CHARS + 1), sec("c", 2000), sec("d", 5000)];
  const pages = docPages(sections);
  assert.deepEqual(pages.map((p) => p.map((s) => s.element_id.slice(2))), [["a", "b", "long"], ["c", "d"]]);
  assert.ok(pages.every((p) => p.reduce((a, s) => a + (s.text.length > INLINE_CHARS ? 0 : s.text.length), 0) <= PAGE_CHARS));
  assert.deepEqual(pages.flat(), sections, "nothing left out or reordered");
});
