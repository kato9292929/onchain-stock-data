import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { parseLargeHoldingCover } = await import("../../lib/edinet.ts");
const { excludeReason, signalReasons, isNoProposal, isInvestmentPurpose, RULES } = await import("../../lib/edinet-signals.ts");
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
  assert.deepEqual(RULES.inventory_purpose, ["商品在庫", "証券業務"]);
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
  assert.ok(isInvestmentPurpose("政策投資"));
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
