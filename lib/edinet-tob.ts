/**
 * Tender offers as cards (docs/work-orders: 原本をそのまま返す → 加工したデータを返す). One card per offer: the
 * registration statement, its amendments, the subject's position statements and the result report, read for the few
 * facts a trader decides on. Everything is read mechanically from fixed rows of the forms; nothing is generated:
 *
 *   terms      買付け等の概要 (purpose, period, price, minimum, maximum; also 対象者の意見 when the offeror states it)
 *   counts     買付予定の株券等の数, row 合計 (planned, minimum, maximum)
 *   ownership  買付け等を行った後における株券等所有割合 (the row's percentage)
 *   opinion    the subject's own words in 当該公開買付けに関する意見の内容…: 賛同 / 反対 / 中立 / 留保, and 応募を推奨 /
 *              判断に委ねる; not read → null with the passage
 *   result     公開買付けの成否 (成立 / 不成立 by its fixed wording) and 買付け等を行った株券等の数, row 合計
 *
 * Numbers are the documents' (commas removed); dates written 2026年12月１日 become 2026-12-01.
 */
import { fillName, type Party } from "./edinet-names";
import { SOURCE_LABEL, EDITED_LABEL, PDL_URL, type EdinetDoc } from "./edinet";
import type { DocSection } from "./edinet-docs";
import type { ReadDoc, SummaryContext } from "./edinet-code-docs-route";

const nfkc = (s: string) => s.normalize("NFKC");
const digits = (s: string) => s.replace(/,/g, "");

/** 2026年12月１日 → 2026-12-01 (all such dates in order). Pure. */
export function jaDates(text: string): string[] {
  return [...nfkc(text).matchAll(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/g)].map(
    ([, y, m, d]) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`,
  );
}

/** The rows of a tab-separated table in a section: first cell → the other cells (notes in （注n） removed). Pure. */
export function rows(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const line of text.split("\n")) {
    const cells = line.split("\t").map((c) => c.trim());
    if (cells.length < 2 || !cells[0]) continue;
    const key = nfkc(cells[0]).replace(/\s+/g, "");
    if (!out.has(key)) out.set(key, cells.slice(1).map((c) => c.replace(/[（(]注\s*[\d０-９]+[)）]/g, "").trim()));
  }
  return out;
}

/** The first row whose heading starts with `head`. Pure. */
const row = (r: Map<string, string[]>, head: string) => {
  for (const [k, v] of r) if (k.startsWith(head)) return v;
  return null;
};

/** A count as written: 118,732口 → { count: "118732", as_written }; ―, －, なし → count null. Pure. */
export function count(cell: string | null | undefined) {
  if (cell == null) return null;
  const c = nfkc(cell);
  const m = /([\d,]+)/.exec(c);
  return { count: m ? digits(m[1]) : null, unit: /口/.test(c) ? "units" : /株/.test(c) ? "shares" : null, as_written: cell };
}

const PER: Record<string, string> = { 株: "share", 口: "unit", 個: "stock acquisition right" };

/** 普通株式１株につき 金10,600円 / 投資口１口当たり125,000円 → [{ per, jpy, as_written }]. Pure. */
export function prices(cell: string | null) {
  if (!cell) return [];
  return [...nfkc(cell).matchAll(/1\s*(株|口|個)\s*(?:につき|当たり|あたり)[、,\s]*金?\s*([\d,]+(?:\.\d+)?)\s*円/g)].map((m) => ({
    per: PER[m[1]],
    jpy: digits(m[2]),
    as_written: m[0],
  }));
}

/** 2026年９月28日（月曜日）から2026年12月14日（月曜日）まで（53営業日） → start, end, business days. Pure. */
export function period(cell: string | null) {
  if (!cell) return null;
  const [start = null, end = null] = jaDates(cell);
  const bd = /(\d+)\s*営業日/.exec(nfkc(cell));
  return { start, end, business_days: bd ? Number(bd[1]) : null };
}

const PURPOSE_EN: [RegExp, string][] = [
  [/非公開化/, "Take private"],
  [/完全子会社化/, "Make a wholly owned subsidiary"],
  [/連結子会社化/, "Make a consolidated subsidiary"],
  [/持分法適用関連会社化/, "Make an equity-method affiliate"],
];

/** The subject's opinion, from its fixed wording; null where none of the fixed words is there. Pure. */
export function opinion(text: string | null) {
  if (!text) return null;
  const t = nfkc(text).slice(0, 6000);
  // The sentence that states the opinion on this offer.
  const sentence = t.split(/(?<=。)|\n/).find((s) => /本公開買付け/.test(s) && /(賛同|反対|中立|留保|保留)/.test(s)) ?? null;
  if (!sentence) return { stance: null, tendering: null, as_written: t.slice(0, 300) };
  const stance = /反対/.test(sentence) ? "oppose" : /賛同/.test(sentence) ? "support" : /中立/.test(sentence) ? "neutral" : "reserved";
  const tendering = /応募(すること)?を推奨|応募推奨/.test(sentence)
    ? "recommended"
    : /応募しない(こと)?を推奨/.test(sentence)
      ? "recommends not tendering"
      : /委ね/.test(sentence)
        ? "left to holders"
        : null;
  return { stance, tendering, as_written: sentence.trim() };
}

/** The offeror's own line in 買付け等の概要: 対象者の意見 賛同及び応募推奨. Pure. */
export function opinionFromOverview(cell: string | null) {
  if (!cell) return null;
  const c = nfkc(cell);
  const stance = /反対/.test(c) ? "oppose" : /賛同/.test(c) ? "support" : /中立/.test(c) ? "neutral" : /留保|保留/.test(c) ? "reserved" : null;
  const tendering = /応募推奨|応募を推奨/.test(c) ? "recommended" : /委ね/.test(c) ? "left to holders" : null;
  return { stance, tendering, as_written: cell };
}

/** 公開買付けの成否 by its fixed wording. Pure. */
export function outcome(text: string | null): "succeeded" | "failed" | "completed" | null {
  if (!text) return null;
  const t = nfkc(text);
  if (/全部の買付け等を行いません|不成立|成立しませんでした/.test(t)) return "failed";
  if (/全部の買付け等を行います|成立いたしました|成立しました/.test(t)) return "succeeded";
  return null;
}

const OFFEROR_SIDE = ["240", "250", "260", "270", "280"];

/**
 * Which offer each document belongs to: the top of its parent chain (amendment → registration, amended position
 * statement → position statement → registration). A document with no parent other than a registration (a result
 * report, a withdrawal) joins the latest earlier offer between the same two parties. Newest offer first; each
 * offer's documents oldest first. Pure.
 */
export function groupOffers(docs: EdinetDoc[]) {
  const byId = new Map(docs.map((d) => [d.doc_id, d]));
  const party = (d: EdinetDoc) =>
    OFFEROR_SIDE.includes(d.doc_type_code ?? "") ? `${d.edinet_code}|${d.subject_edinet_code}` : `${d.subject_edinet_code}|${d.edinet_code}`;
  const top = (d: EdinetDoc) => {
    let id = d.doc_id;
    const seen = new Set<string>();
    for (let cur: EdinetDoc | undefined = d; cur?.parent_doc_id && !seen.has(cur.doc_id); cur = byId.get(cur.parent_doc_id)) {
      seen.add(cur.doc_id);
      id = cur.parent_doc_id;
    }
    return id;
  };
  const offers = new Map<string, { party: string; docs: EdinetDoc[] }>();
  for (const d of [...docs].sort((a, b) => (a.submit_datetime ?? "").localeCompare(b.submit_datetime ?? ""))) {
    let root = top(d);
    if (root === d.doc_id && d.doc_type_code !== "240") {
      const earlier = [...offers.entries()].filter(([, o]) => o.party === party(d)).pop();
      if (earlier) root = earlier[0];
    }
    const o = offers.get(root) ?? { party: party(d), docs: [] };
    o.docs.push(d);
    offers.set(root, o);
  }
  return [...offers.entries()]
    .map(([root, o]) => ({ root, party: o.party, docs: o.docs }))
    .sort((a, b) => (b.docs.at(-1)?.submit_datetime ?? "").localeCompare(a.docs.at(-1)?.submit_datetime ?? ""));
}

const find = (sections: DocSection[], local: RegExp, ja?: RegExp) =>
  sections.find((s) => local.test(s.element_id.split(":").pop() ?? "") || (!!ja && !!s.label_ja && ja.test(s.label_ja)))?.text ?? null;

/**
 * The premium as the filing states it (算定の基礎: 「公表日の前営業日である…の終値…円に対して21.4％、同日までの１ヶ月平均…に対して
 * 21.1％ … のプレミアム」): the first such sentence, per base, as written. A discount (ディスカウント) is negative. Not computed. Pure.
 */
export function premium(sections: DocSection[]) {
  for (const sct of sections) {
    const t = current(nfkc(sct.text));
    for (const sentence of t.split(/(?<=。)/)) {
      if (!/(プレミアム|ディスカウント)/.test(sentence) || !/(公表|発表)/.test(sentence) || !/[%％]/.test(sentence)) continue;
      const out: { base: string; pct: string; reference_price_jpy: string | null }[] = [];
      const rx = /(終値|(\d{1,2})\s*(?:ヶ|か|カ|箇|ケ)月(?:間)?[^円%、。]{0,16}?平均[^円%、。]{0,12}?)\s*(?:の)?\s*([\d,]+(?:\.\d+)?)?\s*円?\s*に対して\s*([\d.]+)\s*[%％]\s*(\(?[^、。]{0,8}?ディスカウント)?/g;
      for (const m of sentence.matchAll(rx)) {
        const base = m[1].startsWith("終値") ? "close" : `${m[2]}-month average`;
        if (out.some((x) => x.base === base)) continue;
        out.push({ base, pct: m[5] ? `-${m[4]}` : m[4], reference_price_jpy: m[3] ? m[3].replace(/,/g, "") : null });
      }
      if (out.length) {
        const ref = /(公表|発表)日の前営業日である\s*(\d{4}年\s*\d{1,2}月\s*\d{1,2}日)/.exec(sentence);
        return { reference_date: ref ? jaDates(ref[2])[0] ?? null : null, values: out, as_written: sentence.trim().slice(0, 400) };
      }
    }
  }
  return null;
}

/** An amendment shows 訂正前 and 訂正後: only what follows the last 訂正後 is the filing's current statement. Pure. */
const current = (t: string) => {
  const i = t.lastIndexOf("訂正後");
  return i >= 0 ? t.slice(i) : t;
};

/** 決済の開始日 as written (the first date after it). Pure. */
export function settlementStart(sections: DocSection[]) {
  for (const sct of sections) {
    const m = /決済の開始日[\s\S]{0,40}?(\d{4}年\s*\d{1,2}月\s*\d{1,2}日)/.exec(current(nfkc(sct.text)));
    if (m) return jaDates(m[1])[0] ?? null;
  }
  return null;
}

/**
 * The offeror's ownership before the offer, from the ownership table's rows: (公開買付者の所有株券等に係る議決権の数 +
 * 特別関係者の所有株券等に係る議決権の数) / 総株主等の議決権の数 × 100, 2 decimals (computed). Pure.
 */
export function ownershipBefore(sections: DocSection[]) {
  const t = find(sections, /^HoldingRatioOfShareCertificatesEtcAfterPurchaseEtcTextBlock$/);
  if (!t) return null;
  const r = rows(t);
  const n = (re: RegExp) => {
    for (const [k, v] of r) if (re.test(k) && !/潜在/.test(k)) {
      const x = nfkc(v[0] ?? "").replace(/[,\s]/g, "");
      if (/^\d+$/.test(x)) return Number(x);
      if (/^[-－―ー]$/.test(x)) return 0;
    }
    return null;
  };
  const own = n(/^公開買付者の所有株券等に係る議決権の数/);
  const special = n(/^特別関係者の所有株券等に係る議決権の数/) ?? 0;
  const all = n(/^対象者の総(株主|投資主)(等)?の議決権の数/);
  if (own == null || !all) return null;
  return { value: (Math.round(((own + special) / all) * 10000) / 100).toFixed(2), voting_rights_total: String(all), computed: true, formula: "(offeror's + specially related parties' voting rights) / all voting rights × 100, from the filing's ownership table" };
}

/**
 * The filers named in 「大量保有報告書等の提出状況」: large shareholding reports the offeror or its specially related
 * parties filed (table rows: report, filer, date; the text after the last 訂正後 when amended). Pure.
 */
export function largeHoldingReportFilers(sections: DocSection[]): string[] {
  const out: string[] = [];
  for (const s of sections) {
    if (!/大量保有報告書等の提出状況/.test((s.label_ja ?? "") + s.text) && !/LargeVolumeHold|LargeShareholding/i.test(s.element_id)) continue;
    for (const line of current(nfkc(s.text)).split("\n")) {
      const cells = line.split(/\t|\s{2,}/).map((c) => c.trim()).filter(Boolean);
      if (cells.length >= 3 && /報告書/.test(cells[0]) && /^\d{4}年/.test(cells[2]) && !/提出者/.test(cells[1]) && !out.includes(cells[1])) out.push(cells[1]);
    }
    if (out.length) return out;
  }
  return out;
}

/** A sentence about another company's squeeze-out: 「<name>スクイーズアウト手続」 with a name other than 本 / 対象者. Pure. */
export function otherCompanySqueeze(sentence: string): boolean {
  for (const m of nfkc(sentence).matchAll(/([\p{Script=Han}\p{Script=Katakana}ー・A-Za-z0-9]{2,})スクイーズアウト/gu)) {
    if (!/^(本|対象者|当該)/.test(m[1]) && !/(本|対象者|当該)$/.test(m[1])) return true;
  }
  return false;
}

/** What the purpose text says about delisting, a squeeze-out, MBO and the offeror's relation to the subject (fixed phrases). Pure. */
export function plans(sections: DocSection[]) {
  const all = nfkc(sections.filter((x) => /Purpose|目的/.test(x.element_id + (x.label_ja ?? ""))).map((x) => x.text).join("\n"));
  if (!all.trim()) return null;
  // Only what is said of the subject: a sentence on another company's squeeze-out (「豊田自動織機スクイーズアウト手続」,
  // named by that company) is left out of what follows.
  const t = all
    .split(/(?<=。)/)
    .filter((x) => !otherCompanySqueeze(x))
    .join("");
  const delisting = /上場廃止(となる|される)(見込み|予定)|上場廃止となります/.test(t) ? true : /上場(を)?維持(する|される)(方針|予定|見込み)/.test(t) ? false : null;
  const method = /株式売渡請求|株券等売渡請求/.test(t) ? "demand for sale of shares (kabushiki uriwatashi seikyu)" : /株式(の)?併合/.test(t) ? "share consolidation" : /投資口(の)?併合/.test(t) ? "unit consolidation" : null;
  const squeeze = method ? true : /スクイーズアウト/.test(t) ? true : null;
  const relation = /対象者の親会社/.test(t)
    ? "parent company of the subject"
    : /対象者の(筆頭株主|主要株主|筆頭投資主|主要投資主)/.test(t)
      ? "major shareholder of the subject"
      : /その他の関係会社/.test(t)
        ? "other affiliated company of the subject"
        : null;
  // 「…いわゆるマネジメント・バイアウト（MBO）に該当します」, not 「…には該当しません」.
  const mbo = t.split(/(?<=。)/).some((x) => /マネジメント・バイアウト|MBO/.test(x) && /該当(いた)?します|として(実施|行)/.test(x) && !/該当(いた)?しません|ではありません|ではなく/.test(x));
  return { delisting_expected: delisting, squeeze_out_planned: squeeze, squeeze_out_method: method, relation_to_subject: relation, mbo };
}

/** The terms an offeror-side document (240 / 250) or a position statement states in 買付け等の概要 and its tables. Pure. */
export function terms(sections: DocSection[]) {
  const overview = find(sections, /^OverviewOfPurchaseEtcTextBlock$/);
  const o = overview ? rows(overview) : new Map<string, string[]>();
  const table = find(sections, /^NumberOfShareCertificatesEtcIntendedToPurchaseTextBlock$/);
  const total = table ? row(rows(table), "合計") : null;
  const ratio = find(sections, /^HoldingRatioOfShareCertificatesEtcAfterPurchaseEtcTextBlock$/);
  const after = ratio ? row(rows(ratio), "買付け等を行った後における株券等所有割合") : null;
  const purpose = row(o, "公開買付けの目的")?.[0] ?? null;
  // Filings on the taxonomy before 2026 have no 買付け等の概要: the period and price are read from their own sections.
  const anyRow = (head: string) => {
    for (const sct of sections) {
      const v = row(rows(sct.text), head);
      if (v) return v;
    }
    return null;
  };
  // The issuer's own tender offer (自己株式の公開買付け) names the class, e.g. 「普通株式 | １株につき、金2,725円」.
  const priceSection = find(sections, /^Price\w*OfPurchase\w*TextBlock$/, /買付け?等の価格/);
  const classRows = priceSection
    ? [...rows(priceSection)].filter(([k]) => /^(株券|投資証券|新株予約権証券|新投資口予約権証券|新株予約権付社債券|普通株式|種類株式|[^\s]{0,6}種株式)/.test(k)).map(([, v]) => v.join(" ")).join(" ")
    : "";
  return {
    purpose: purpose ? { en: PURPOSE_EN.find(([r]) => r.test(purpose))?.[1] ?? null, ja: purpose } : null,
    price: row(o, "買付け等の価格") ? prices(row(o, "買付け等の価格")!.join(" ")) : prices(classRows),
    period: period(row(o, "買付け等の期間")?.[0] ?? anyRow("買付け等の期間")?.[0] ?? null),
    planned: total ? count(total[0]) : null,
    minimum: count(total?.[1] ?? row(o, "買付予定数の下限")?.[0]),
    maximum: count(total?.[2] ?? row(o, "買付予定数の上限")?.[0]),
    // The table's row: the ownership if every share planned is bought.
    ownership_after_if_all_bought_pct: after ? (/([\d.]+)/.exec(nfkc(after.at(-1) ?? ""))?.[1] ?? null) : null,
    // The overview's note: the ownership if only the minimum is bought (「当該買付予定数の下限…株券等所有割合…は、66.80％」).
    ownership_after_at_minimum_pct: overview
      ? (/買付予定数の下限[\s\S]{0,600}?株券等所有割合[\s\S]{0,600}?は、?\s*([\d.]+)\s*[%％]/.exec(nfkc(overview))?.[1] ?? null)
      : null,
    opinion_stated_by_offeror: opinionFromOverview(row(o, "対象者の意見")?.[0] ?? null),
  };
}

export const opinionText = (sections: DocSection[]) =>
  find(sections, /^Opinion\w*RegardingSaidTenderOffer/, /当該公開買付けに関する意見/);

/** A result report's outcome and counts (row 合計 of 買付け等を行った株券等の数: tendered, purchased). Pure. */
export function result(sections: DocSection[]) {
  const ok = find(sections, /SuccessOrFailure/, /公開買付けの成否/);
  const table = find(sections, /^NumberOf(Listed)?ShareCertificatesEtcAcquiredByPurchase/, /買付け等を行った(上場)?株券等の数/);
  const r = table ? rows(table) : new Map<string, string[]>();
  const total = row(r, "合計");
  // An issuer's own tender offer (発行者による公開買付報告書) has no 成否 and writes the counts as rows: 応募数 / 買付数.
  const own = !total ? { tendered: row(r, "応募数")?.[0] ?? null, purchased: row(r, "買付数")?.[0] ?? null } : null;
  // Its rows name the unit in the heading (応募数(株)), not in the cell.
  const unitOf = (head: string) => ([...r.keys()].find((k) => k.startsWith(head))?.includes("口") ? "units" : "shares");
  const withUnit = (c: ReturnType<typeof count>, head: string) => (c && own && !c.unit ? { ...c, unit: unitOf(head) } : c);
  const tendered = withUnit(count(total?.[0] ?? own?.tendered), "応募数");
  const purchased = withUnit(count(total?.[1] ?? own?.purchased), "買付数");
  const asWritten = ok ? nfkc(ok).replace(/^.*?】\s*/, "").slice(0, 300) : table ? nfkc(table).replace(/\t/g, " ").replace(/[ \u3000]+/g, " ").trim().slice(0, 300) : null;
  return {
    outcome: outcome(ok) ?? (!ok && purchased?.count && Number(purchased.count) > 0 ? ("completed" as const) : null),
    tendered,
    purchased,
    ownership_after_pct: (() => {
      const ratio = find(sections, /^HoldingRatioOfShareCertificatesEtcAfterPurchaseEtcTextBlock$/);
      const after = ratio ? row(rows(ratio), "買付け等を行った後における株券等所有割合") : null;
      return after ? (/([\d.]+)/.exec(nfkc(after.at(-1) ?? ""))?.[1] ?? null) : null;
    })(),
    as_written: asWritten,
  };
}

/** An offer's status on `today` (Japan date): its last day is "ends today", the day after "ended". Pure. */
export function offerStatus(a: { withdrawn: boolean; outcome: string | null; resultReported: boolean; end: string | null; today: string }): string | null {
  if (a.withdrawn) return "withdrawn";
  if (a.outcome) return `result reported: ${a.outcome}`;
  if (a.resultReported) return "result reported";
  if (!a.end) return null;
  if (a.end > a.today) return "open";
  if (a.end === a.today) return "open, period ends today";
  return "period ended, no result report yet";
}

const OFFER_CARDS = 3;
const MAX_READS = 14;
const pdf = (id: string) => `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${encodeURIComponent(id)}.pdf`;
const day = (d: EdinetDoc) => d.submit_datetime?.slice(0, 10) ?? null;
const newest = (docs: EdinetDoc[], codes: string[]) => [...docs].reverse().find((d) => codes.includes(d.doc_type_code ?? "")) ?? null;

export const TOB_PROCESSED_BY =
  "onchain-stock-data — EDINET の書類一覧（直近 365 日）から、その銘柄が買付者または対象者になっている公開買付の書類（240〜320）を集め、" +
  "親書類のつながりで 1 件の公開買付ごとにまとめ、各書類のインライン XBRL から決まった欄だけを機械で読んだもの：買付け等の概要（目的・期間・価格・下限・上限）、" +
  "買付予定の株券等の数の「合計」の行、買付け等を行った後における株券等所有割合の行、意見表明報告書の意見の文（賛同・反対・中立・留保、応募の推奨・判断に委ねる、の決まった言い方）、" +
  "公開買付報告書の成否の文と買付け等を行った株券等の数の「合計」の行。数字は原本の値（桁区切りを外しただけ）、日付は西暦の年月日に直しただけ。モデルは使っていない。" +
  "名前は EDINET コードリストのまま（英字名がなければ日本語のまま、訳さない）。";

/** The cards for a company's tender offers (newest first). */
export async function tobSummary(ctx: SummaryContext) {
  const offers = groupOffers(ctx.docs).slice(0, OFFER_CARDS);
  // What to read: per offer the latest offeror-side terms, the latest position statement and the result; then the
  // other registrations / amendments for the period history, newest first, up to MAX_READS in all.
  const must: EdinetDoc[] = [];
  const more: EdinetDoc[] = [];
  for (const o of offers) {
    // An amendment states only what it changes: the original registration and position statement are read too.
    const first = (codes: string[]) => o.docs.find((d) => codes.includes(d.doc_type_code ?? "")) ?? null;
    for (const d of [newest(o.docs, ["240", "250"]), first(["240"]), newest(o.docs, ["290", "300"]), first(["290"]), newest(o.docs, ["270", "280"])])
      if (d && !must.includes(d)) must.push(d);
    more.push(...[...o.docs].reverse().filter((d) => ["240", "250"].includes(d.doc_type_code ?? "") && !must.includes(d)));
  }
  const toRead = [...must, ...more].slice(0, MAX_READS);
  const read = await ctx.readMany(toRead);
  const party = (edinet: string | null | undefined, fallback: string | null) => {
    const e = edinet ? ctx.names?.entries?.get(edinet) : null;
    return { name_en: e?.name_en ?? null, name_ja: e?.name ?? fallback, code: e?.code ?? null, edinet_code: edinet ?? null } as Party;
  };
  const today = new Date(ctx.now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const cards = offers.map((o, i) => {
    const [offerorCode, subjectCode] = o.party.split("|");
    const offerorDoc = o.docs.find((d) => d.edinet_code === offerorCode);
    const subjectDoc = o.docs.find((d) => d.edinet_code === subjectCode);
    // The newest filing that states the terms (an amendment may state only a change).
    const stated = (codes: string[]) =>
      [...o.docs].reverse().filter((d) => codes.includes(d.doc_type_code ?? "") && read.get(d.doc_id)).map((d) => ({ d, t: terms(read.get(d.doc_id)!.sections) })).find((x) => x.t.period);
    const st = stated(["240", "250"]) ?? stated(["290", "300"]);
    const termsDoc = st?.d ?? null;
    const t = st?.t ?? null;
    // The subject's newest position statement that states its opinion.
    const ops = [...o.docs].reverse().filter((d) => ["290", "300"].includes(d.doc_type_code ?? "") && read.get(d.doc_id)).map((d) => ({ d, op: opinion(opinionText(read.get(d.doc_id)!.sections)) }));
    const found = ops.find((x) => x.op?.stance) ?? ops.find((x) => x.op) ?? null;
    const pos = found?.d ?? null;
    const op = found?.op ?? null;
    const resDoc = newest(o.docs, ["270", "280"]);
    const res = resDoc && read.get(resDoc.doc_id) ? result(read.get(resDoc.doc_id)!.sections) : null;
    const withdrawn = o.docs.some((d) => d.doc_type_code === "260");
    const offerorFiled = o.docs.filter((d) => ["240", "250"].includes(d.doc_type_code ?? ""));
    const history = offerorFiled
      .map((d) => ({ d, r: read.get(d.doc_id) as ReadDoc | null | undefined }))
      .filter((x) => x.r)
      .map(({ d, r }) => ({ d, x: terms(r!.sections) }))
      // An amendment that does not restate the overview says nothing here.
      .filter(({ x }) => x.period?.end)
      .map(({ d, x }) => ({ filed: day(d), document: d.doc_type_code === "240" ? "registration" : "amendment", end: x.period!.end, business_days: x.period!.business_days, price_jpy: x.price.map((p) => p.jpy) }));
    const end = t?.period?.end ?? null;
    // The offeror's filings read, newest first: the first that states a thing is used.
    const offerorRead = [...offerorFiled].reverse().map((d) => read.get(d.doc_id)).filter((r): r is ReadDoc => !!r);
    const first = <T>(f: (x: DocSection[]) => T | null) => offerorRead.map((r) => f(r.sections)).find((x) => x != null) ?? null;
    const pl = first(plans);
    const offeror = party(offerorCode, offerorDoc?.filer_name ?? null);
    const self = offerorCode === subjectCode;
    const offerorType =
      self
        ? "the subject itself (self tender offer)"
        : pl?.mbo
          ? "management buyout (MBO)"
          : /投資事業有限責任組合|ファンド|リミテッド・パートナーシップ|Fund|L\.?P\.?$/i.test(nfkc(offeror.name_ja ?? "") + " " + (offeror.name_en ?? ""))
            ? "fund"
            : "company";
    const priceHistory = history
      .filter((h, k) => k === 0 || h.price_jpy.join("/") !== history[k - 1].price_jpy.join("/"))
      .map((h) => ({ filed: h.filed, price_jpy: h.price_jpy }));
    return {
      ref: `T${i + 1}`,
      offeror,
      subject: party(subjectCode, subjectDoc?.filer_name ?? null),
      offeror_type: offerorType,
      relation_to_subject: self ? null : (pl?.relation_to_subject ?? null),
      status: offerStatus({ withdrawn, outcome: res?.outcome ?? null, resultReported: !!resDoc, end, today }),
      purpose: t?.purpose ?? null,
      price: t?.price ?? [],
      price_history: priceHistory,
      // The filing that states the premium against the most bases (an amendment may restate only the close).
      premium: offerorRead.map((r) => premium(r.sections)).filter((x) => x).sort((a, b) => b!.values.length - a!.values.length)[0] ?? null,
      period: t?.period ?? null,
      period_history: history,
      ...(history.length < offerorFiled.length
        ? { period_history_note: `${offerorFiled.length} registration / amendment filings; ${history.length} state the period (others were not read, or state only other changes)` }
        : {}),
      // Only from the filing that set the current period or a later one: an older filing's date predates an extension.
      settlement_start: (() => {
        const since = termsDoc?.submit_datetime ?? "";
        return [...offerorFiled].reverse().filter((d) => (d.submit_datetime ?? "") >= since).map((d) => read.get(d.doc_id)).filter((r): r is ReadDoc => !!r).map((r) => settlementStart(r.sections)).find((x) => x) ?? null;
      })(),
      planned: t?.planned ?? null,
      minimum: t?.minimum ?? null,
      maximum: t?.maximum ?? null,
      ownership_before_pct: first(ownershipBefore),
      // Filers of the large shareholding reports the registration lists for the offeror's side.
      large_holding_report_filers: first((x) => { const f = largeHoldingReportFilers(x); return f.length ? f : null; }) ?? [],
      // The minimum as a share of all voting rights (computed): what tendering must reach for the offer to succeed.
      minimum_pct_of_voting_rights: (() => {
        const all = first(ownershipBefore)?.voting_rights_total;
        const min = t?.minimum?.count;
        return all && min ? { value: ((Number(min) / Number(all)) * 100).toFixed(2), computed: true, formula: "minimum / all voting rights × 100 (the registration's table)" } : null;
      })(),
      // An issuer buying its own shares does not take itself private: what its filing says of a squeeze-out or
      // delisting is about another company (e.g. one whose shares it sells back), so neither is shown.
      delisting_expected: self ? null : (pl?.delisting_expected ?? null),
      squeeze_out: self || !pl ? null : { planned: pl.squeeze_out_planned, method: pl.squeeze_out_method },
      ownership_after_pct: t ? { if_all_bought: t.ownership_after_if_all_bought_pct, at_minimum: t.ownership_after_at_minimum_pct } : null,
      subject_opinion: op?.stance
        ? { ...op, filed: pos ? day(pos) : null, by: "subject (position statement)" }
        : t?.opinion_stated_by_offeror?.stance
          ? { ...t.opinion_stated_by_offeror, filed: termsDoc ? day(termsDoc) : null, by: "offeror (as stated in its registration)" }
          : op
            ? { ...op, filed: pos ? day(pos) : null, by: "subject (position statement): not read" }
            : null,
      result: res ? { ...res, filed: resDoc ? day(resDoc) : null } : null,
      filings: { count: o.docs.length, first: day(o.docs[0]), last: day(o.docs[o.docs.length - 1]), latest_doc_id: o.docs[o.docs.length - 1]?.doc_id ?? null },
    };
  });
  // Another offer for the same subject whose period overlaps (a competing offer).
  cards.forEach((c, i) => {
    const subj = offers[i].party.split("|")[1];
    const rivals = cards.filter((x, k) =>
      k !== i && offers[k].party.split("|")[1] === subj && offers[k].party !== offers[i].party &&
      !!c.period?.start && !!c.period?.end && !!x.period?.start && !!x.period?.end && x.period.start <= c.period.end && c.period.start <= x.period.end);
    (c as Record<string, unknown>).competing_offers = rivals.map((x) => x.ref);
  });
  // English names: the code list's, else the one the company states in its own annual report, else romaji beside the Japanese.
  await Promise.all(cards.flatMap((c) => [c.offeror, c.subject]).map((p) => fillName(p, ctx.names)));
  for (const c of cards) for (const p of [c.offeror, c.subject]) delete p.edinet_code;
  return {
    company: ctx.company,
    tender_offers: cards,
    ...(groupOffers(ctx.docs).length > cards.length ? { older_offers: groupOffers(ctx.docs).length - cards.length } : {}),
    source: {
      provider: "EDINET (Financial Services Agency, Japan)",
      attribution: SOURCE_LABEL,
      terms: PDL_URL,
      edited: EDITED_LABEL,
      processed_by: TOB_PROCESSED_BY,
      pipeline: "edinet-tender-offers-v3",
      documents: offers.flatMap((o, i) => o.docs.map((d) => ({ card: `T${i + 1}`, doc_id: d.doc_id, doc_type_code: d.doc_type_code, filed: day(d), read: read.has(d.doc_id), url: pdf(d.doc_id) }))),
    },
  };
}
