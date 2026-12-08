import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { terms, result, opinion, groupOffers, jaDates, prices } = await import("../../lib/edinet-tob.ts");
const { reshape } = await import("../../lib/edinet.ts");
// Sections as read in production (2026-12-05): NYK's registration for NS United (S100ZL2Y, page 1), and the result
// report of the January offer for Sankei Real Estate (S100Y52O).
const FIX = JSON.parse(readFileSync("scripts/__tests__/fixtures/edinet-tob-sections.json", "utf8"));

test("tob: terms from the registration's fixed rows (9110, NYK)", () => {
  const t = terms(FIX.reg9110p1);
  assert.deepEqual(t.purpose, { en: "Take private", ja: "非公開化" });
  assert.deepEqual(t.price, [{ per: "share", jpy: "10600", as_written: "1株につき 金10,600円" }]);
  assert.deepEqual(t.period, { start: "2026-12-01", end: "2027-01-04", business_days: 21 });
  assert.equal(t.planned.count, "11379288");
  assert.equal(t.minimum.count, "3524275");
  assert.equal(t.minimum.unit, "shares");
  assert.equal(t.maximum.count, null);
  assert.equal(t.ownership_after_if_all_bought_pct, "100.00");
  assert.equal(t.ownership_after_at_minimum_pct, "66.80");
  assert.deepEqual(t.opinion_stated_by_offeror, { stance: "support", tendering: "recommended", as_written: "賛同及び応募推奨" });
});

test("tob: the position statement's overview gives the same terms (9110, NS United)", () => {
  const t = terms(FIX.op9110);
  assert.equal(t.price[0].jpy, "10600");
  assert.equal(t.minimum.count, "3524275");
  assert.equal(t.maximum.as_written, "なし");
});

test("tob: a result report — failed, tendered 138,376 units (2972, January offer)", () => {
  const r = result(FIX.res2972);
  assert.equal(r.outcome, "failed");
  assert.equal(r.tendered.count, "138376");
  assert.equal(r.tendered.unit, null);
  assert.equal(r.purchased.count, null);
});

test("tob: the subject's opinion from its fixed wording; anything else is not judged", () => {
  assert.deepEqual(
    opinion("(1) 意見の内容\n当社は、2026年11月28日開催の取締役会において、本公開買付けに賛同する旨の意見を表明するとともに、当社の株主の皆様に対して、本公開買付けへの応募を推奨する旨を決議いたしました。"),
    { stance: "support", tendering: "recommended", as_written: "当社は、2026年11月28日開催の取締役会において、本公開買付けに賛同する旨の意見を表明するとともに、当社の株主の皆様に対して、本公開買付けへの応募を推奨する旨を決議いたしました。" },
  );
  assert.equal(opinion("本公開買付けに賛同する旨の意見を表明するとともに、本公開買付けに応募するか否かについては、投資主の皆様のご判断に委ねる旨を決議しました。").tendering, "left to holders");
  assert.equal(opinion("本公開買付けに反対する旨の意見を表明します。").stance, "oppose");
  assert.equal(opinion("当社は検討中です。").stance, null);
  assert.deepEqual(jaDates("2026年９月28日（月曜日）から2026年12月14日"), ["2026-09-28", "2026-12-14"]);
  assert.deepEqual(prices("投資口１口当たり125,000円").map((p) => [p.per, p.jpy]), [["unit", "125000"]]);
});

test("tob: filings grouped into offers by their parent chain; a result report joins the earlier offer", () => {
  const raw = (o) => reshape({ withdrawalStatus: "0", ...o });
  const docs = [
    raw({ docID: "R1", docTypeCode: "240", edinetCode: "EOFF", subjectEdinetCode: "ESUB", submitDateTime: "2026-01-07 09:00" }),
    raw({ docID: "P1", docTypeCode: "290", edinetCode: "ESUB", subjectEdinetCode: "EOFF", parentDocID: "R1", submitDateTime: "2026-01-07 10:00" }),
    raw({ docID: "A1", docTypeCode: "250", edinetCode: "EOFF", subjectEdinetCode: "ESUB", parentDocID: "R1", submitDateTime: "2026-02-19 09:00" }),
    raw({ docID: "X1", docTypeCode: "270", edinetCode: "EOFF", subjectEdinetCode: "ESUB", submitDateTime: "2026-05-19 09:00" }),
    raw({ docID: "R2", docTypeCode: "240", edinetCode: "EOFF", subjectEdinetCode: "ESUB", submitDateTime: "2026-09-28 09:00" }),
    raw({ docID: "P2", docTypeCode: "290", edinetCode: "ESUB", subjectEdinetCode: "EOFF", parentDocID: "R2", submitDateTime: "2026-09-28 10:00" }),
    raw({ docID: "Q2", docTypeCode: "300", edinetCode: "ESUB", subjectEdinetCode: "EOFF", parentDocID: "P2", submitDateTime: "2026-12-01 10:00" }),
  ];
  const g = groupOffers(docs);
  assert.deepEqual(g.map((o) => [o.root, o.docs.map((d) => d.doc_id)]), [["R2", ["R2", "P2", "Q2"]], ["R1", ["R1", "P1", "A1", "X1"]]]);
});

test("tob: a registration on the pre-2026 taxonomy (no 買付け等の概要): period and price from their own sections", () => {
  const t = terms(FIX.jan240);
  assert.deepEqual(t.period, { start: "2026-01-07", end: "2026-02-19", business_days: 30 });
  assert.deepEqual(t.price.map((p) => [p.per, p.jpy]), [["unit", "125000"]]);
  assert.equal(t.minimum.count, "247563");
  assert.equal(t.purpose, null);
});

test("tob: premium as the registration states it (Tiger, 2972, January)", async () => {
  const { premium } = await import("../../lib/edinet-tob.ts");
  const p = premium(FIX.jan240);
  assert.equal(p.reference_date, "2026-01-05");
  assert.deepEqual(p.values.map((v) => [v.base, v.pct, v.reference_price_jpy]), [
    ["close", "21.4", "103000"],
    ["1-month average", "21.1", "103189"],
    ["3-month average", "23.2", "101498"],
    ["6-month average", "26.4", "98926"],
  ]);
});

test("tob: a discount is negative; settlement start; plans from fixed phrases", async () => {
  const { premium, settlementStart, plans } = await import("../../lib/edinet-tob.ts");
  const s = (element_id, text) => [{ element_id: `x:${element_id}`, label_ja: null, text }];
  const d = premium(s("BasisTextBlock", "本公開買付けの公表日の前営業日である2026年３月２日の終値1,000円に対して10.0％のディスカウントを行った価格です。"));
  assert.equal(d.values[0].pct, "-10.0");
  assert.equal(settlementStart(s("SettlementTextBlock", "（２）【決済の開始日】\n2027年１月12日（火曜日）")), "2027-01-12");
  const p = plans(s("PurposeOfPurchaseEtcTextBlock", "対象者株式は所定の手続を経て上場廃止となる見込みです。…株式併合を行うことを対象者に要請する予定です。公開買付者は対象者の親会社であり"));
  assert.equal(p.delisting_expected, true);
  assert.equal(p.squeeze_out_method, "share consolidation");
  assert.equal(p.relation_to_subject, "parent company of the subject");
});

test("tob: amendments read after 訂正後; MBO only when affirmed; a dash holding is zero", async () => {
  const { settlementStart, plans, premium, ownershipBefore } = await import("../../lib/edinet-tob.ts");
  const s = (element_id, text) => [{ element_id: `x:${element_id}`, label_ja: null, text }];
  assert.equal(settlementStart(s("ATextBlock", "（訂正前）\n決済の開始日 2026年４月２日\n（訂正後）\n決済の開始日 2026年５月25日")), "2026-05-25");
  assert.equal(plans(s("PurposeOfPurchaseEtcTextBlock", "本公開買付けは、いわゆるマネジメント・バイアウト（MBO）には該当しません。")).mbo, false);
  assert.equal(plans(s("PurposeOfPurchaseEtcTextBlock", "本取引は、いわゆるマネジメント・バイアウト（MBO）に該当します。")).mbo, true);
  const p = premium(s("BTextBlock", "公表日の前営業日である2026年９月25日の終値104,200円に対して19.96％、同日までの過去１ヶ月間の終値の単純平均値104,500円に対して19.62％のプレミアムを加えた価格です。"));
  assert.deepEqual(p.values.map((v) => [v.base, v.pct]), [["close", "19.96"], ["1-month average", "19.62"]]);
  const own = ownershipBefore(s("HoldingRatioOfShareCertificatesEtcAfterPurchaseEtcTextBlock", "公開買付者の所有株券等に係る議決権の数（2026年1月7日現在）（個）(d)\t－\n特別関係者の所有株券等に係る議決権の数（2026年1月7日現在）（個）(g)\t4,671\n対象者の総投資主等の議決権の数（2025年8月31日現在）（個）(j)\t467,099"));
  assert.equal(own.value, "1.00");
});

test("tob: ownership before from the table as filed by an investment corporation's offeror (2972, T1)", async () => {
  const { ownershipBefore } = await import("../../lib/edinet-tob.ts");
  const t = "区分\t議決権の数\n公開買付者の所有株券等に係る議決権の数（2026年９月25日現在）（個）(d)\t－\n特別関係者の所有株券等に係る議決権の数（2026年９月25日現在）（個）(g)\t91,463\n対象者の総投資主の議決権の数（2026年２月28日現在）（個）(j)\t467,099";
  assert.equal(ownershipBefore([{ element_id: "x:HoldingRatioOfShareCertificatesEtcAfterPurchaseEtcTextBlock", label_ja: null, text: t }]).value, "19.58");
});

test("tob: filers of the offeror side's large shareholding reports, after the last 訂正後", async () => {
  const { largeHoldingReportFilers } = await import("../../lib/edinet-tob.ts");
  const text = "（訂正前）\n変更報告書No.13\tシティインデックスイレブンス\t2026年８月７日\n（訂正後）\n名称\t提出者\t提出年月日\n変更報告書No.14\tシティインデックスイレブンス\t2026年10月２日\n大量保有報告書\t株式会社ATRA\t2026年１月23日";
  assert.deepEqual(largeHoldingReportFilers([{ element_id: "x:Foo", label_ja: "大量保有報告書等の提出状況", text }]), ["シティインデックスイレブンス", "株式会社ATRA"]);
});

test("tob: a self tender offer's price row names the class (普通株式)", async () => {
  const { terms } = await import("../../lib/edinet-tob.ts");
  const t = terms([{ element_id: "jptoi_cor:PriceOfPurchaseEtcTextBlock", label_ja: "買付け等の価格等", text: "上場株券等の種類\t買付け等の価格\n普通株式\t１株につき、金2,725円" }]);
  assert.equal(t.price[0].jpy, "2725");
});

test("tender offer status: the last day is 'ends today', the next day 'ended' (Japan date)", async () => {
  const { offerStatus } = await import("../../lib/edinet-tob.ts");
  const at = (today) => offerStatus({ withdrawn: false, outcome: null, resultReported: false, end: "2026-12-07", today });
  assert.equal(at("2026-12-06"), "open");
  assert.equal(at("2026-12-07"), "open, period ends today");
  assert.equal(at("2026-12-08"), "period ended, no result report yet");
  assert.equal(offerStatus({ withdrawn: false, outcome: "completed", resultReported: true, end: "2026-04-27", today: "2026-12-08" }), "result reported: completed");
});

test("issuer's own tender offer report (7203, S100Y1FI): counts from 応募数 / 買付数, no 成否 → completed", () => {
  const sections = [
    { element_id: "jptoi_cor:NumberOfListedShareCertificatesEtcAcquiredByPurchaseEtcTextBlock", label_ja: "買付け等を行った上場株券等の数", text: "上場株券等の種類\t普通株式\n応募数(株)\t1,193,574,956\n買付数(株)\t1,192,330,962" },
  ];
  const r = result(sections);
  assert.equal(r.outcome, "completed");
  assert.equal(r.tendered.count, "1193574956");
  assert.equal(r.purchased.count, "1192330962");
  assert.equal(r.purchased.unit, "shares");
  assert.match(r.as_written, /応募数\(株\) 1,193,574,956/);
  // Found by its Japanese heading too, whatever the element is named.
  assert.equal(result([{ ...sections[0], element_id: "x:Other" }]).purchased.count, "1192330962");
  // A third party's report keeps its 合計 row and 成否 sentence.
  const third = result(FIX.res2972);
  assert.notEqual(third.outcome, "completed");
});

test("squeeze-out: another company's (「豊田自動織機スクイーズアウト手続」) is not the subject's", async () => {
  const { plans, otherCompanySqueeze } = await import("../../lib/edinet-tob.ts");
  const other = "当社は、豊田自動織機株券等を非公開化するための一連の手続(以下「豊田自動織機スクイーズアウト手続」といいます。)の完了後に自己株式を取得します。";
  assert.equal(otherCompanySqueeze(other), true);
  assert.equal(otherCompanySqueeze("対象者の株主を公開買付者のみとするための一連の手続(以下「本スクイーズアウト手続」といいます。)を実施する予定です。"), false);
  assert.equal(otherCompanySqueeze("いわゆるスクイーズアウトを行う予定です。"), false);
  const sec = (text) => [{ element_id: "jptoo-ton_cor:PurposeOfPurchaseEtcTextBlock", label_ja: "買付け等の目的", text }];
  assert.equal(plans(sec(other)).squeeze_out_planned, null);
  assert.equal(plans(sec("対象者の株主を公開買付者のみとするための一連の手続(以下「本スクイーズアウト手続」といいます。)を実施する予定です。")).squeeze_out_planned, true);
});
