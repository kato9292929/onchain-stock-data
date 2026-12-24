/**
 * Share buybacks as progress (docs/work-orders: 原本をそのまま返す → 加工したデータを返す). A company files a
 * 自己株券買付状況報告書 every month while a buyback runs; each resolution becomes one row with the months as columns.
 * Read mechanically from the fixed rows of 取得の状況 and 保有状況:
 *
 *   取締役会(2026年７月31日)での決議状況 (取得期間2026年８月３日～2027年１月31日)   cap shares, cap yen
 *   計                                         shares and yen bought in the month
 *   報告月末現在の累計取得自己株式                   cumulative shares and yen
 *   自己株式取得の進捗状況(％)                      progress (shares, yen) as written
 *   発行済株式総数 / 保有自己株式数                   issued and treasury shares
 *
 * Numbers are the reports' (commas removed). One value is computed: the cap as a share of issued shares.
 */
import { SOURCE_LABEL, EDITED_LABEL, PDL_URL, type EdinetDoc } from "./edinet";
import type { DocSection } from "./edinet-docs";
import type { SummaryContext } from "./edinet-code-docs-route";
import { jaDates } from "./edinet-tob";

const nfkc = (s: string) => s.normalize("NFKC");
const nums = (cells: string[]) => cells.map((c) => nfkc(c).replace(/[,\s]|\(上限\)|上限/g, "")).filter((c) => /^\d+(\.\d+)?%?$/.test(c)).map((c) => c.replace(/%$/, ""));

export interface ResolutionMonth {
  as_of: string | null;
  resolved_by: "board" | "shareholders";
  resolved_on: string | null;
  period: { start: string | null; end: string | null };
  cap: { shares: string | null; jpy: string | null };
  month: { shares: string | null; jpy: string | null };
  cumulative: { shares: string | null; jpy: string | null };
  progress_pct: { shares: string | null; jpy: string | null };
  /** Every resolution date the row names (a buyback re-resolved by later board meetings), when more than one. */
  resolutions?: string[];
  /** true when the report says the shares are bought by a tender offer (公開買付け). */
  by_tender_offer?: boolean;
}

/** One report's 取得の状況 section: a block per resolution row. Pure. */
export function acquisitions(text: string, resolvedBy: "board" | "shareholders"): ResolutionMonth[] {
  if (/該当事項はありません/.test(text) && !/決議状況/.test(text)) return [];
  const asOf = /(\d{4}年\s*\d{1,2}月\s*\d{1,2}日)\s*現在/.exec(nfkc(text));
  const out: ResolutionMonth[] = [];
  let cur: ResolutionMonth | null = null;
  for (const line of text.split("\n")) {
    const cells = line.split("\t").map((c) => c.trim());
    const head = nfkc(cells[0] ?? "").replace(/\s+/g, "");
    if (/決議状況/.test(head)) {
      // 「取締役会(2025年６月３日、2026年１月14日および2026年３月30日)での決議状況 … 取得期間(…〜…)」: the dates before
      // 取得期間 are resolutions, the ones after it the period.
      const t = nfkc(cells[0]);
      const at = t.indexOf("取得期間");
      const resolvedDates = at >= 0 ? jaDates(t.slice(0, at)) : [];
      const [resolvedOn = null, start = null, end = null] = at >= 0 ? [resolvedDates[0] ?? null, ...jaDates(t.slice(at))] : jaDates(cells[0]);
      const n = nums(cells.slice(1));
      cur = {
        as_of: asOf ? jaDates(asOf[1])[0] ?? null : null,
        resolved_by: resolvedBy,
        resolved_on: resolvedOn,
        period: { start, end },
        cap: { shares: n.length >= 2 ? n[n.length - 2] : n[0] ?? null, jpy: n.length >= 2 ? n[n.length - 1] : null },
        month: { shares: null, jpy: null },
        cumulative: { shares: null, jpy: null },
        progress_pct: { shares: null, jpy: null },
        ...(resolvedDates.length > 1 ? { resolutions: resolvedDates } : {}),
      };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    // The period on a line of its own.
    if (/^取得期間/.test(head)) {
      const [s = null, e = null] = jaDates(cells.join(" "));
      cur.period = { start: s, end: e };
      continue;
    }
    if (/公開買付けによる取得/.test(nfkc(line))) cur.by_tender_offer = true;
    const n = nums(cells.slice(1));
    if (head === "計" && n.length >= 2) cur.month = { shares: n[n.length - 2], jpy: n[n.length - 1] };
    else if (head.startsWith("報告月末現在の累計取得自己株式") && n.length >= 2) cur.cumulative = { shares: n[n.length - 2], jpy: n[n.length - 1] };
    else if (head.startsWith("自己株式取得の進捗状況") && n.length >= 2) cur.progress_pct = { shares: n[n.length - 2], jpy: n[n.length - 1] };
  }
  // No purchase in the month: the 計 row is absent or dashes.
  return out;
}

/** 発行済株式総数 and 保有自己株式数 of a report's 保有状況. Pure. */
export function holdings(text: string | null) {
  const get = (label: string) => {
    if (!text) return null;
    for (const line of text.split("\n")) {
      const cells = line.split("\t");
      if (nfkc(cells[0] ?? "").replace(/\s+/g, "").startsWith(label)) return nums(cells.slice(1))[0] ?? null;
    }
    return null;
  };
  return { issued_shares: get("発行済株式総数"), treasury_shares: get("保有自己株式数") };
}

const sec = (sections: DocSection[], local: RegExp) => sections.find((s) => local.test(s.element_id.split(":").pop() ?? ""))?.text ?? null;

/** Everything one report says, by resolution. Pure. */
export function readReport(sections: DocSection[]) {
  const board = sec(sections, /^AcquisitionsByResolutionOfBoardOfDirectorsMeeting/);
  const meeting = sec(sections, /^AcquisitionsByResolutionOfShareholdersMeeting/);
  return {
    resolutions: [...(meeting ? acquisitions(meeting, "shareholders") : []), ...(board ? acquisitions(board, "board") : [])],
    ...holdings(sec(sections, /^HoldingOfTreasuryShares/)),
  };
}

/** cap / issued × 100, rounded to 2 decimals (computed). Pure. */
export function capPct(cap: string | null, issued: string | null) {
  if (!cap || !issued || Number(issued) === 0) return null;
  return { value: (Math.round((Number(cap) / Number(issued)) * 10000) / 100).toFixed(2), computed: true, formula: "cap shares / issued shares × 100 (issued shares of the latest report)" };
}

/**
 * What was bought before the first month shown (its report is older than the window, or was not read): the cumulative
 * total minus the months shown, exact (computed). Nothing when they add up. Pure.
 */
export function earlier(months: Record<string, { shares: string | null; jpy: string | null }>, cumulative: { shares: string | null; jpy: string | null } | null) {
  const sum = (k: "shares" | "jpy") => Object.values(months).reduce((a, m) => a + BigInt(m[k] ?? "0"), BigInt(0));
  const gap = (k: "shares" | "jpy") => (cumulative?.[k] && /^\d+$/.test(cumulative[k]!) ? BigInt(cumulative[k]!) - sum(k) : null);
  const s = gap("shares");
  const y = gap("jpy");
  if (!s || s <= BigInt(0)) return {};
  const first = Object.keys(months).sort()[0] ?? null;
  return {
    before_months_shown: {
      before: first,
      shares: s.toString(),
      jpy: y && y > BigInt(0) ? y.toString() : null,
      computed: true,
      formula: "cumulative minus the months shown (those months' reports are older than 180 days or were not read)",
    },
  };
}

const MAX_READS = 8;
const pdf = (id: string) => `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${encodeURIComponent(id)}.pdf`;

export const BUYBACK_PROCESSED_BY =
  "onchain-stock-data — EDINET の書類一覧（直近 180 日）から、その銘柄の自己株券買付状況報告書（220）と訂正（230）を集め、各報告書のインライン XBRL の" +
  "「取得の状況」の表（決議状況の行、計、報告月末現在の累計取得自己株式、自己株式取得の進捗状況）と「保有状況」（発行済株式総数、保有自己株式数）を機械で読み、" +
  "決議（決議した機関と最初の決議日）ごとに 1 行、報告月を列にしたもの（後の取締役会で上限や期間を変えた決議も同じ 1 行で、上限と期間は最新の報告のもの、前の上限は cap_history）。数字は原本の値（桁区切りを外しただけ）。計算した値は発行済株式総数に対する上限の割合だけ（computed）。モデルは使っていない。";

/** One report as read, oldest first in the list given to buybackRows. */
export interface ReadBuybackReport { doc_id: string; submitted: string | null; rep: ReturnType<typeof readReport> }

/**
 * The rows, newest resolution first. Pure. A resolution is the same buyback in every report that names the same body
 * and the same (first) resolution date: a later board meeting that raises the cap or moves the period re-resolves it
 * (「取締役会(2026年８月４日および2026年11月５日)での決議状況」), and it is still one buyback whose cumulative total carries on,
 * so it stays one row — the cap and period are the newest report's, the earlier caps are in cap_history. Only when one
 * report itself lists two rows with the same body and date are they told apart by their period and cap.
 */
export function buybackRows(reports: ReadBuybackReport[]) {
  type Cap = { shares: string | null; jpy: string | null };
  const rows = new Map<string, {
    resolved_by: string; resolved_on: string | null; period: { start: string | null; end: string | null }; cap: Cap;
    caps: { cap: Cap; until: string | null }[];
    months: Record<string, { shares: string | null; jpy: string | null; doc_id: string }>; latest: ResolutionMonth | null; issued: string | null; treasury: string | null; docs: string[];
  }>();
  const sameCap = (a: Cap, b: Cap) => a.shares === b.shares && a.jpy === b.jpy;
  for (const { doc_id, submitted, rep } of reports) {
    const base = (x: ResolutionMonth) => `${x.resolved_by}|${x.resolved_on}`;
    const count = new Map<string, number>();
    for (const x of rep.resolutions) count.set(base(x), (count.get(base(x)) ?? 0) + 1);
    for (const x of rep.resolutions) {
      const key = count.get(base(x))! > 1 ? `${base(x)}|${x.period.start}|${x.cap.shares}|${x.cap.jpy}` : base(x);
      const row = rows.get(key) ?? { resolved_by: x.resolved_by, resolved_on: x.resolved_on, period: x.period, cap: x.cap, caps: [], months: {}, latest: null, issued: null, treasury: null, docs: [] };
      const month = x.as_of?.slice(0, 7) ?? submitted?.slice(0, 7) ?? "?";
      row.months[month] = { ...x.month, doc_id };
      if (!row.latest || (x.as_of ?? "") >= (row.latest.as_of ?? "")) {
        // The cap changed: keep the one it replaced, with the last report that still showed it.
        if (row.latest && !sameCap(row.latest.cap, x.cap)) row.caps.push({ cap: row.latest.cap, until: row.latest.as_of });
        row.latest = x;
        row.issued = rep.issued_shares;
        row.treasury = rep.treasury_shares;
      }
      row.docs.push(doc_id);
      rows.set(key, row);
    }
  }
  return [...rows.values()]
    .sort((a, b) => (b.resolved_on ?? "").localeCompare(a.resolved_on ?? ""))
    .map((r) => {
      const cap = r.latest?.cap ?? r.cap;
      return {
        resolved_by: r.resolved_by,
        resolved_on: r.resolved_on,
        ...(r.latest?.resolutions ? { resolutions: r.latest.resolutions } : {}),
        ...(r.latest?.by_tender_offer ? { by_tender_offer: true } : {}),
        period: r.latest?.period ?? r.period,
        cap,
        ...(r.caps.length ? { cap_history: r.caps.map((c) => ({ shares: c.cap.shares, jpy: c.cap.jpy, last_reported: c.until })) } : {}),
        cap_pct_of_issued: capPct(cap.shares, r.issued),
        months: Object.fromEntries(Object.entries(r.months).sort(([a], [b]) => a.localeCompare(b)).map(([m, v]) => [m, { shares: v.shares, jpy: v.jpy }])),
        cumulative: { as_of: r.latest?.as_of ?? null, ...(r.latest?.cumulative ?? { shares: null, jpy: null }) },
        ...earlier(r.months, r.latest?.cumulative ?? null),
        progress_pct: r.latest?.progress_pct ?? null,
        issued_shares: r.issued,
        treasury_shares: r.treasury,
        latest_doc_id: Object.entries(r.months).sort(([a], [b]) => b.localeCompare(a))[0]?.[1].doc_id ?? r.docs[r.docs.length - 1] ?? null,
      };
    });
}

/** The buyback rows of a company (newest resolution first). */
export async function buybackSummary(ctx: SummaryContext) {
  // Newest first; an amended report (230) replaces the report of its month.
  const docs = ctx.docs.slice(0, MAX_READS);
  const read = await ctx.readMany(docs);
  const reports: ReadBuybackReport[] = [];
  for (const d of [...docs].reverse()) {
    const r = read.get(d.doc_id);
    if (r) reports.push({ doc_id: d.doc_id, submitted: d.submit_datetime ?? null, rep: readReport(r.sections) });
  }
  const out = buybackRows(reports);
  return {
    company: ctx.company,
    unit: { shares: "shares", jpy: "JPY (yen, as filed)" },
    buybacks: out,
    source: {
      provider: "EDINET (Financial Services Agency, Japan)",
      attribution: SOURCE_LABEL,
      terms: PDL_URL,
      edited: EDITED_LABEL,
      processed_by: BUYBACK_PROCESSED_BY,
      pipeline: "edinet-buybacks-v4",
      documents: docs.map((d: EdinetDoc) => ({ doc_id: d.doc_id, doc_type_code: d.doc_type_code, filed: d.submit_datetime?.slice(0, 10) ?? null, read: !!read.get(d.doc_id), url: pdf(d.doc_id) })),
      ...(ctx.docs.length > docs.length ? { older_reports: ctx.docs.length - docs.length } : {}),
    },
  };
}
