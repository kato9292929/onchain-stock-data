import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { parseLargeHoldingCover } = await import("../../lib/edinet.ts");
const { excludeReason, specialBasis, signalReasons, isNoProposal, flagWords, RULES } = await import("../../lib/edinet-signals.ts");
const { classifyDay, latestBusinessDay, signalOut } = await import("../../lib/edinet-signals-day.ts");

// The FSA's 2026 sample 大量保有報告書 (政策投資, 該当事項はありません。, 法第27条の23第１項, 5.13%).
const SAMPLE = readFileSync("scripts/__tests__/fixtures/edinet-jplvh010000-fsa-sample-2026.xbrl", "utf8");
const edit = (xml, map) => Object.entries(map).reduce((s, [a, b]) => s.split(a).join(b), xml);

const doc = (id, o = {}) => ({
  doc_id: id,
  edinet_code: "E99999",
  issuer_edinet_code: "E88888",
  withdrawn: false,
  sec_code: null,
  filer_name: "Holder",
  doc_description: "大量保有報告書",
  doc_type_code: "350",
  submit_datetime: "2026-11-27 15:00",
  period_start: null,
  period_end: null,
  ...o,
});

const holding = (o = {}, holders = [{ name: "A", ratio_pct: 5, shares_held: 1, purpose: "純投資", important_proposal: "該当事項なし" }]) => ({
  ratio_pct: 5.5,
  ratio_last_report_pct: null,
  change_pt: null,
  shares_held: 100,
  shares_outstanding: 1000,
  base_date: null,
  filing_requirement_date: "2026-11-20",
  reason: null,
  issuer_code: "68710",
  issuer_name: "日本マイクロニクス",
  holders,
  ...o,
});

test("signals: the cover page gives 根拠条文 and the title", () => {
  assert.deepEqual(parseLargeHoldingCover(SAMPLE), { clause: "法第27条の23第１項", title: "大量保有報告書" });
});

test("signals: 重要提案行為 'none' in the spec's and the FSA sample's wording; anything else is a proposal", () => {
  assert.ok(isNoProposal("該当事項なし"));
  assert.ok(isNoProposal("該当事項はありません。"));
  assert.ok(isNoProposal(" 該当事項はありません "));
  assert.ok(isNoProposal(null));
  assert.ok(isNoProposal("－"));
  assert.ok(!isNoProposal("発行者の経営陣に対し、株主還元の拡充を提案することがある。"));
});

test("signals: special regime (description or 根拠条文 27条の26) and dealer inventory are left out", () => {
  assert.equal(excludeReason({ kind: "change", doc_description: "変更報告書（特例対象株券等）", clause: null, holding: null }), "special_exemption");
  assert.equal(excludeReason({ kind: "change", doc_description: "変更報告書", clause: "法第27条の26第１項", holding: null }), "special_exemption");
  const inv = holding({}, [{ name: "野村證券", ratio_pct: 5, shares_held: 1, purpose: "証券業務に係る商品在庫として保有", important_proposal: "該当事項なし" }]);
  assert.equal(excludeReason({ kind: "change", doc_description: "変更報告書", clause: "法第27条の25第１項", holding: inv }), "dealer_inventory");
  assert.equal(excludeReason({ kind: "initial", doc_description: "大量保有報告書", clause: "法第27条の23第１項", holding: holding() }), null);
  for (const purpose of ["ディーリング目的", "貸株（レンディング）取引に係る保有"]) {
    const h = holding({}, [{ name: "証券会社", ratio_pct: 5, shares_held: 1, purpose, important_proposal: null }]);
    assert.equal(excludeReason({ kind: "change", doc_description: "変更報告書", clause: "法第27条の25第１項", holding: h }), "dealer_inventory", purpose);
  }
  assert.deepEqual(RULES.inventory_purpose, ["商品在庫", "証券業務", "ディーリング", "レンディング"]);
});

test("signals: new_5pct, purpose_flag, big_increase and crossed_10pct", () => {
  const base = { doc_description: "", clause: "法第27条の25第１項" };
  assert.deepEqual(signalReasons({ ...base, kind: "initial", holding: holding() }), ["new_5pct"]);
  // A change down below 5%, purely for investment: nothing.
  assert.deepEqual(signalReasons({ ...base, kind: "change", holding: holding({ ratio_pct: 4.9, ratio_last_report_pct: 6, change_pt: -1.1 }) }), []);
  assert.deepEqual(signalReasons({ ...base, kind: "change", holding: holding({ ratio_pct: 8.1, ratio_last_report_pct: 6, change_pt: 2.1 }) }), ["big_increase"]);
  assert.deepEqual(signalReasons({ ...base, kind: "change", holding: holding({ ratio_pct: 10.2, ratio_last_report_pct: 9.4, change_pt: 0.8 }) }), ["crossed_10pct"]);
  const activist = holding({ ratio_pct: 6.2, ratio_last_report_pct: 5.1, change_pt: 1.1 }, [
    { name: "Fund", ratio_pct: 6.2, shares_held: 1, purpose: "投資及び状況に応じて経営陣への助言、重要提案行為等を行うこと", important_proposal: "該当事項なし" },
  ]);
  assert.deepEqual(signalReasons({ ...base, kind: "change", holding: activist }), ["purpose_flag"]);
  const proposal = holding({}, [{ name: "Fund", ratio_pct: 5.5, shares_held: 1, purpose: "純投資", important_proposal: "取締役の選任を提案する予定" }]);
  assert.deepEqual(signalReasons({ ...base, kind: "initial", holding: proposal }), ["new_5pct", "purpose_flag"]);
  // Not news: an asset manager, a founder's 安定株主, 純投資 / 政策投資 (option A: only the flag words count).
  for (const purpose of ["純投資", "政策投資", "顧客の資産運用のため", "投資一任契約に基づく顧客の資産運用", "安定株主として長期保有"]) {
    const h = holding({ ratio_pct: 6, ratio_last_report_pct: 5.5, change_pt: 0.5 }, [{ name: "X", ratio_pct: 6, shares_held: 1, purpose, important_proposal: null }]);
    assert.deepEqual(signalReasons({ ...base, kind: "change", holding: h }), [], purpose);
  }
  // 経営参加 next to 安定株主 is a founder's holding company: not flagged. Alone it is.
  assert.deepEqual(flagWords("発行会社の創業者の資産管理会社として経営参加を助成し、安定株主として長期保有"), []);
  assert.deepEqual(flagWords("経営参加"), ["経営参加"]);
  assert.deepEqual(flagWords("発行者の非公開化を目的として公開買付けを実施"), ["非公開化", "公開買付"]);
  assert.deepEqual(flagWords("ＭＢＯによる非公開化"), ["非公開化"], "full-width text is normalized");
  // "None" as real filings write it, and a pointer to the purpose: not a proposal by itself.
  for (const v of ["該当なし", "該当事項無", "該当事項無し", "該当ありません。", "該当無し。", "該当事項ありません", "特にありません。", "該等事項はありません。", "上記（2）保有目的に記載のとおり。", "詳細については、上記「（２）保有目的」に記載のとおりである。"]) {
    assert.ok(isNoProposal(v), v);
  }
  assert.ok(!isNoProposal("提出者は、2026年4月21日付書面により、発行者に対し、株主総会の議題に関する提案を行った"));
});

test("signals: a day — special read from the list without XBRL, the FSA sample kept as new_5pct, an unreadable report counted apart", async () => {
  const read = [];
  const xbrl = {
    S1: SAMPLE,
    S2: edit(SAMPLE, { "政策投資": "証券業務に係る商品在庫", "大量保有報告書</jplvh_cor:DocumentTitleCoverPage>": "変更報告書</jplvh_cor:DocumentTitleCoverPage>" }),
  };
  const day = await classifyDay(
    "2026-11-27",
    [
      doc("S1"),
      doc("S2", { doc_description: "変更報告書" }),
      doc("S3", { doc_description: "変更報告書（特例対象株券等）" }),
      doc("S4", { doc_description: "変更報告書" }),
      doc("S5", { withdrawn: true }),
      doc("S6", { doc_type_code: "120", doc_description: "有価証券報告書" }),
    ],
    async (id) => {
      read.push(id);
      if (!xbrl[id]) throw new Error("not found");
      return xbrl[id];
    },
  );
  assert.deepEqual(read.sort(), ["S1", "S2", "S4"], "the special report's XBRL is not read");
  assert.equal(day.total, 4, "350 / 360 only, withdrawn left out");
  assert.equal(day.excluded, 2);
  assert.equal(day.unreadable, 1);
  const byId = Object.fromEntries(day.filings.map((f) => [f.doc_id, f]));
  assert.equal(byId.S2.excluded, "dealer_inventory");
  assert.equal(byId.S3.excluded, "special_exemption");
  assert.deepEqual(byId.S1.reasons, ["new_5pct"]);
  assert.deepEqual(byId.S4.reasons, [], "unreadable is never a signal");
  const out = signalOut(byId.S1);
  assert.equal(out.code, "8888");
  assert.equal(out.kind, "initial");
  assert.equal(out.holders[0].important_proposal, "該当事項はありません。", "the original text, not shortened");
  assert.equal(out.token_mint, null);
});

test("signals: the latest business day is the newest JST date with documents", async () => {
  const lists = { "2026-11-27": [doc("X")] };
  const d = await latestBusinessDay(new Date("2026-11-29T03:00:00Z"), async (ymd) => lists[ymd] ?? []);
  assert.equal(d, "2026-11-27");
});

test("signals: a correction is judged by the report it corrects, never by its own 法第27条の25第3項", () => {
  const corr = { kind: "correction", doc_description: "訂正報告書（大量保有報告書・変更報告書）", holding: null };
  // Its own cover: 27条の25第3項 is the clause of every correction, general or special.
  assert.equal(excludeReason({ ...corr, clause: "法第27条の25第3項" }), null);
  // The corrected report was general (e.g. an activist's 変更報告書): kept for evaluation, whatever the correction's XBRL says.
  assert.equal(excludeReason({ ...corr, clause: "法第27条の26第2項", original_clause: "法第27条の25第1項" }), null);
  // The corrected report was special.
  assert.equal(specialBasis({ ...corr, clause: "法第27条の25第3項", original_clause: "法第27条の26第2項第3号" }), "original_clause");
  // The original could not be read: only a 27条の26 in the correction's own XBRL counts.
  assert.equal(specialBasis({ ...corr, clause: "法第27条の26第1項", original_clause: null }), "clause");
});

test("signals: a day reads the corrected report through parentDocID", async () => {
  const general = SAMPLE; // 法第27条の23第１項
  const special = edit(SAMPLE, { "法第27条の23第１項": "法第27条の26第１項" });
  const corrDoc = (id, parent) => doc(id, { doc_type_code: "360", doc_description: "訂正報告書（大量保有報告書・変更報告書）", parent_doc_id: parent });
  const xbrl = { C1: edit(SAMPLE, { "法第27条の23第１項": "法第27条の25第3項" }), C2: edit(SAMPLE, { "法第27条の23第１項": "法第27条の25第3項" }), C3: special, PG: general, PS: special };
  const day = await classifyDay("2026-11-27", [corrDoc("C1", "PG"), corrDoc("C2", "PS"), corrDoc("C3", null)], async (id) => {
    if (!xbrl[id]) throw new Error("not found");
    return xbrl[id];
  });
  const byId = Object.fromEntries(day.filings.map((f) => [f.doc_id, f]));
  assert.equal(byId.C1.excluded, null, "corrects a general report");
  assert.equal(byId.C1.original_clause, "法第27条の23第１項");
  assert.equal(byId.C2.excluded, "special_exemption");
  assert.equal(byId.C2.special_basis, "original_clause");
  assert.equal(byId.C3.special_basis, "clause", "no parent: its own XBRL 根拠条文");
  assert.equal(signalOut(byId.C1).parent_doc_id, "PG");
});
