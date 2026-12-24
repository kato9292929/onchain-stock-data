/**
 * The English text at the top of each EDINET response, so a buyer reading it in a chat can read it as it is.
 * Built mechanically from the response's own fields: every number, date and judgement is the JSON value put into a
 * fixed sentence. No model, nothing added or left out beyond what the fields hold.
 */
import { contentsLine } from "./edinet-esr-contents";

/** "50684952" → "50,684,952"; "-1520307.5" → "-1,520,307.5". Pure. */
export function commas(v: string | null | undefined): string {
  if (v == null) return "–";
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(v);
  if (!m) return v;
  return `${m[1]}${m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${m[3] ?? ""}`;
}
// Full-width letters and digits (Ｔｉｇｅｒ) as plain ASCII; the name itself is not translated.
export const name = (x: { name_en?: string | null; name_ja?: string | null; name_romaji?: string } | null | undefined) =>
  x?.name_en ||
  (x?.name_ja ? `${x.name_ja.replace(/[Ａ-Ｚａ-ｚ０-９　]/g, (c) => c.normalize("NFKC"))}${x.name_romaji ? ` (${x.name_romaji})` : ""}` : "–");
const pct = (v: string | null | undefined) => (v == null ? "–" : `${v}%`);
const signed = (v: string | null | undefined) => (v == null ? "–" : `${v.startsWith("-") ? "" : "+"}${v}%`);

// ---------- financials ----------

type Fin = {
  company: { code: string; name_en: string | null; name_ja: string | null };
  report: { type: string; submitted: string | null; fiscal_year_end: string | null; accounting_standard: string | null };
  periods: string[];
  figures: Record<string, { label: string; unit: string; values: Record<string, string | null> } | null>;
  ratios: Record<string, { values?: Record<string, string | null>; value?: string | null; computed?: boolean; not_computed?: string[] }>;
};

const FIN_ROWS: [string, string][] = [
  ["revenue", "Revenue"], ["operating_income", "Operating income"], ["ordinary_income", "Ordinary income"], ["pretax_income", "Pretax income"],
  ["net_income_parent", "Net income (owners of parent)"], ["total_assets", "Total assets"], ["equity", "Equity"],
  ["operating_cf", "Operating CF"], ["investing_cf", "Investing CF"], ["financing_cf", "Financing CF"], ["cash", "Cash & equivalents"],
  ["eps", "EPS (JPY)"], ["bps", "BPS (JPY)"], ["dps", "DPS (JPY)"], ["employees", "Employees"],
];
const RATIO_ROWS: [string, string][] = [
  ["roe", "ROE %"], ["roa", "ROA %"], ["operating_margin", "Operating margin %"], ["equity_ratio", "Equity ratio %"],
  ["payout_ratio", "Payout ratio %"], ["revenue_growth", "Revenue YoY %"], ["net_income_growth", "Net income YoY %"],
];

export function financialsText(input: object): string {
  const b = input as Fin;
  const p = b.periods;
  const last = p.at(-1) ?? "";
  const f = (k: string, fy = last) => b.figures[k]?.values[fy] ?? null;
  const r = (k: string, fy = last) => b.ratios[k]?.values?.[fy] ?? null;
  const lines: string[] = [];
  lines.push(`${name(b.company)} (${b.company.code}) — ${b.report.type} filed ${b.report.submitted ?? "–"}, fiscal year ended ${b.report.fiscal_year_end ?? "–"}, ${b.report.accounting_standard ?? "–"}. Amounts in JPY mn.`);
  lines.push("");
  const latest: string[] = [];
  if (f("revenue")) latest.push(`revenue ${commas(f("revenue"))} (${signed(r("revenue_growth"))} YoY)`);
  if (f("operating_income")) latest.push(`operating income ${commas(f("operating_income"))} (margin ${pct(r("operating_margin"))})`);
  if (f("ordinary_income")) latest.push(`ordinary income ${commas(f("ordinary_income"))}`);
  if (f("net_income_parent")) latest.push(`net income attributable to owners of the parent ${commas(f("net_income_parent"))} (${signed(r("net_income_growth"))} YoY)`);
  if (f("eps")) latest.push(`EPS JPY ${commas(f("eps"))}`);
  if (f("dps")) latest.push(`DPS JPY ${commas(f("dps"))}`);
  for (const [k, l] of [["roe", "ROE"], ["equity_ratio", "equity ratio"], ["payout_ratio", "payout ratio"]]) if (r(k)) latest.push(`${l} ${pct(r(k))}`);
  if (latest.length) lines.push(`${last}: ${latest.join("; ")}.`);
  const cagr = [["revenue_cagr_3y", "revenue"], ["net_income_cagr_3y", "net income"]].filter(([k]) => b.ratios[k]?.value != null);
  if (cagr.length) lines.push(`3-year CAGR (${p.at(-4)}→${last}): ${cagr.map(([k, l]) => `${l} ${pct(b.ratios[k].value)}`).join(", ")}.`);
  lines.push("");
  lines.push(`| | ${p.join(" | ")} |`);
  lines.push(`|---|${p.map(() => "---:").join("|")}|`);
  for (const [k, l] of FIN_ROWS) if (b.figures[k]) lines.push(`| ${l} | ${p.map((fy) => commas(f(k, fy))).join(" | ")} |`);
  // A ratio with no value in any year (a bank has no revenue to divide by) is left out of the table.
  for (const [k, l] of RATIO_ROWS) if (b.ratios[k]?.values && p.some((fy) => r(k, fy) != null)) lines.push(`| ${l} | ${p.map((fy) => r(k, fy) ?? "–").join(" | ")} |`);
  lines.push("");
  const missing = FIN_ROWS.filter(([k]) => !b.figures[k]).map(([, l]) => l);
  if (missing.length) lines.push(`Not in this report: ${missing.join(", ")}.`);
  const nc = b.ratios.payout_ratio?.not_computed;
  if (nc?.length) lines.push(`Payout ratio not computed for ${nc.join(", ")}: dividends per share there are on the share count before a stock split, EPS after it.`);
  lines.push("Ratios are the report's own where it states them; the others are computed here (formulas in the JSON). – = not shown.");
  return lines.join("\n");
}

// ---------- tender offers ----------

type Count = { count: string | null; unit: string | null; as_written?: string | null } | null;
type Card = {
  ref: string;
  offeror: { name_en: string | null; name_ja: string | null; code: string | null };
  subject: { name_en: string | null; name_ja: string | null; code: string | null };
  status: string | null;
  purpose: { en: string | null; ja: string | null } | null;
  price: { per: string; jpy: string | null; as_written?: string }[];
  period: { start: string | null; end: string | null; business_days: number | null } | null;
  period_history: { filed: string; end: string | null }[];
  planned: Count; minimum: Count; maximum: Count;
  ownership_after_pct: { if_all_bought: string | null; at_minimum: string | null } | null;
  subject_opinion: { stance: string | null; tendering: string | null; filed?: string | null; by?: string | null } | null;
  result: { outcome: string | null; tendered: Count; purchased: Count; filed?: string | null; ownership_after_pct?: string | null } | null;
  filings: { count: number; first: string | null; last: string | null };
  offeror_type?: string; relation_to_subject?: string | null;
  price_history?: { filed: string; price_jpy: (string | null)[] }[];
  premium?: { reference_date: string | null; values: { base: string; pct: string }[] } | null;
  settlement_start?: string | null;
  ownership_before_pct?: { value: string } | null;
  delisting_expected?: boolean | null;
  squeeze_out?: { planned: boolean | null; method: string | null } | null;
  competing_offers?: string[];
  minimum_pct_of_voting_rights?: { value: string } | null;
  offeror_side_in_large_holding_report?: { filed: string | null; filer: { name_en: string | null; name_ja: string | null; name_romaji?: string }; ratio_pct: number | null; holders: number; offeror_is: string };
};

const who = (x: Card["offeror"]) => `${name(x)}${x.code ? ` (${x.code})` : ""}`;
const cnt = (c: Count) => (c?.count ? `${commas(c.count)}${c.unit ? ` ${c.unit}` : ""}` : null);
const STANCE: Record<string, string> = { support: "supports the offer", oppose: "opposes the offer", neutral: "is neutral", reserved: "reserves its opinion" };
const TENDER: Record<string, string> = { recommended: "recommends tendering", "left to holders": "leaves tendering to holders", "recommends not tendering": "recommends not tendering" };

export function tenderOffersText(b: { company: { code: string; name_en: string | null; name_ja: string | null }; tender_offers: Card[]; older_offers?: number }): string {
  const lines = [`Tender offers involving ${name(b.company)} (${b.company.code}): ${b.tender_offers.length}${b.older_offers ? ` (+${b.older_offers} older not shown)` : ""}.`];
  for (const c of b.tender_offers) {
    lines.push("");
    lines.push(`${c.ref}: ${who(c.offeror)} → ${who(c.subject)}. Status: ${c.status ?? "–"}.`);
    if (c.offeror_type) lines.push(`- Offeror: ${c.offeror_type}${c.relation_to_subject ? `; ${c.relation_to_subject}` : ""}.`);
    if (c.competing_offers?.length) lines.push(`- Competing offer for the same subject in the same period: ${c.competing_offers.join(", ")}.`);
    if (c.purpose?.en) lines.push(`- Purpose: ${c.purpose.en}.`);
    if (c.price.length) lines.push(`- Price: ${c.price.map((x) => `JPY ${commas(x.jpy)} per ${x.per}`).join("; ")}.`);
    if ((c.price_history?.length ?? 0) > 1) lines.push(`- Price changed: ${c.price_history!.map((h) => `JPY ${h.price_jpy.map((x) => commas(x)).join("/")} (${h.filed})`).join(" → ")}.`);
    if (c.premium) lines.push(`- Premium as stated${c.premium.reference_date ? ` (vs ${c.premium.reference_date})` : ""}: ${c.premium.values.map((v) => `${v.base} ${v.pct.startsWith("-") ? v.pct : `+${v.pct}`}%`).join(", ")}.`);
    if (c.period) lines.push(`- Period: ${c.period.start ?? "–"} to ${c.period.end ?? "–"}${c.period.business_days ? ` (${c.period.business_days} business days)` : ""}.`);
    if (c.settlement_start) lines.push(`- Settlement starts: ${c.settlement_start}.`);
    const ends = c.period_history.map((h) => h.end).filter((e, i, a) => e && e !== a[i - 1]);
    if (ends.length > 1) lines.push(`- End date changed: ${ends.join(" → ")}.`);
    const q = [cnt(c.planned) && `planned ${cnt(c.planned)}`, cnt(c.minimum) ? `minimum ${cnt(c.minimum)}` : c.minimum ? "no minimum" : null, cnt(c.maximum) ? `maximum ${cnt(c.maximum)}` : c.maximum ? "no maximum" : null].filter(Boolean);
    if (q.length) lines.push(`- Shares sought: ${q.join("; ")}.`);
    if (c.ownership_before_pct) lines.push(`- Offeror's ownership before: ${c.ownership_before_pct.value}% (offeror and specially related parties as the registration counts them; computed from its voting-rights table).`);
    const side = c.offeror_side_in_large_holding_report;
    if (side) lines.push(`- Offeror's side in the latest large shareholding report (${side.filed ?? "–"}): ${side.ratio_pct ?? "–"}% held by ${side.holders} holder${side.holders === 1 ? "" : "s"} jointly; ${side.offeror_is === "not named" ? `filed by ${name(side.filer)}, which the registration lists among the offeror side's large shareholding reports (the offeror itself is not a holder in it)` : `the offeror is ${side.offeror_is}${side.offeror_is === "a joint holder" ? `, filer ${name(side.filer)}` : ""}`}.`);
    if (c.minimum_pct_of_voting_rights) lines.push(`- The minimum is ${c.minimum_pct_of_voting_rights.value}% of all voting rights (computed): the offer succeeds only if tenders reach it.`);
    const o = c.ownership_after_pct;
    if (o && (o.if_all_bought || o.at_minimum)) lines.push(`- Offeror's ownership after: ${[o.if_all_bought && `${o.if_all_bought}% if all are bought`, o.at_minimum && `${o.at_minimum}% at the minimum`].filter(Boolean).join(", ")}.`);
    const yn = (b: boolean | null | undefined) => (b === true ? "yes" : b === false ? "no" : null);
    const plan = [yn(c.delisting_expected) && `delisting expected: ${yn(c.delisting_expected)}`, c.squeeze_out?.planned && `squeeze-out planned${c.squeeze_out.method ? ` (${c.squeeze_out.method})` : ""}`].filter(Boolean);
    if (plan.length) lines.push(`- ${plan.join("; ")}.`);
    const s = c.subject_opinion;
    if (s?.stance || s?.tendering) {
      lines.push(`- Subject's opinion${s.filed ? ` (${s.filed}${s.by && !/^subject/.test(s.by) ? `, as stated by the ${s.by}` : ""})` : ""}: ${[s.stance && (STANCE[s.stance] ?? s.stance), s.tendering && (TENDER[s.tendering] ?? s.tendering)].filter(Boolean).join(", ")}.`);
    } else lines.push("- Subject's opinion: not read mechanically (see subject_opinion.as_written).");
    if (c.result) {
      const t = c.result.tendered?.count ? `${commas(c.result.tendered.count)} tendered` : null;
      const pu = c.result.purchased?.count ? `${commas(c.result.purchased.count)} purchased` : null;
      lines.push(`- Result${c.result.filed ? ` (${c.result.filed})` : ""}: ${c.result.outcome ?? "–"}${t || pu ? ` — ${[t, pu].filter(Boolean).join(", ")}` : ""}${c.result.ownership_after_pct ? `; offeror's ownership after: ${c.result.ownership_after_pct}%` : ""}.`);
    }
    lines.push(`- Filings: ${c.filings.count}, ${c.filings.first ?? "–"} to ${c.filings.last ?? "–"}.`);
  }
  lines.push("");
  lines.push("Names: EDINET's code list English name, else the English name the company states in its own annual report, else the Japanese name with its reading in romaji. Opinions and results are read from fixed phrases of the filings; the original sentence is in the JSON.");
  return lines.join("\n");
}

// ---------- buybacks ----------

type Buyback = {
  resolved_by: string; resolved_on: string | null; period: { start: string | null; end: string | null };
  cap: { shares: string | null; jpy: string | null }; cap_pct_of_issued: { value: string } | null;
  resolutions?: string[];
  cap_history?: { shares: string | null; jpy: string | null; last_reported: string | null }[];
  months: Record<string, { shares: string | null; jpy: string | null }>;
  cumulative: { as_of: string | null; shares: string | null; jpy: string | null };
  progress_pct: { shares: string | null; jpy: string | null } | null;
  issued_shares: string | null; treasury_shares: string | null;
  before_months_shown?: { before: string | null; shares: string; jpy: string | null };
};

export function buybacksText(b: { company: { code: string; name_en: string | null; name_ja: string | null }; buybacks: Buyback[] }): string {
  const lines = [`Share buybacks of ${name(b.company)} (${b.company.code}) from its monthly buyback reports: ${b.buybacks.length} resolution${b.buybacks.length === 1 ? "" : "s"}.`];
  for (const x of b.buybacks) {
    lines.push("");
    const cap = [x.cap.shares && `${commas(x.cap.shares)} shares`, x.cap.jpy && `JPY ${commas(x.cap.jpy)}`].filter(Boolean).join(" / ");
    lines.push(`${x.resolved_by === "board" ? "Board" : "Shareholders' meeting"} resolution of ${x.resolved_on ?? "–"}: up to ${cap || "–"}${x.cap_pct_of_issued ? ` (${x.cap_pct_of_issued.value}% of issued shares)` : ""}, ${x.period.start ?? "–"} to ${x.period.end ?? "–"}.`);
    if (x.cap_history?.length) {
      const was = x.cap_history.map((c) => `${[c.shares && `${commas(c.shares)} shares`, c.jpy && `JPY ${commas(c.jpy)}`].filter(Boolean).join(" / ") || "–"} (last reported ${c.last_reported ?? "–"})`).join("; ");
      lines.push(`- Cap changed${x.resolutions?.length ? ` by later resolutions (${x.resolutions.slice(1).join(", ")})` : ""}; earlier cap: ${was}.`);
    }
    const e = x.before_months_shown;
    if (e) lines.push(`- Before ${e.before ?? "–"} (older reports, not shown month by month): ${commas(e.shares)} shares${e.jpy ? `, JPY ${commas(e.jpy)}` : ""} (total minus the months below)`);
    for (const [m, v] of Object.entries(x.months)) lines.push(`- ${m}: ${v.shares ? `${commas(v.shares)} shares, JPY ${commas(v.jpy)}` : "none bought"}`);
    lines.push(`- Total to ${x.cumulative.as_of ?? "–"}: ${commas(x.cumulative.shares)} shares, JPY ${commas(x.cumulative.jpy)}${x.progress_pct ? ` — ${pct(x.progress_pct.shares)} of the share cap, ${pct(x.progress_pct.jpy)} of the yen cap, as reported` : ""}.`);
    if (x.issued_shares) lines.push(`- Issued shares ${commas(x.issued_shares)}; treasury shares ${commas(x.treasury_shares)}.`);
  }
  return lines.join("\n");
}

// ---------- extraordinary reports ----------

export function extraordinaryText(b: {
  company: { code: string; name_en: string | null; name_ja: string | null };
  reports: { filed: string | null; type: string | null; reasons: { reason: string | null; reason_ja: string | null; contents?: Record<string, unknown> }[] | null }[];
  older?: unknown[];
}): string {
  const lines = [`Extraordinary reports of ${name(b.company)} (${b.company.code}), newest first: ${b.reports.length}${b.older?.length ? ` (+${b.older.length} older, dates only in the JSON)` : ""}.`, ""];
  for (const r of b.reports) {
    const reasons = (r.reasons ?? []).map((x) => { const c = contentsLine(x.contents ?? null); return (x.reason ?? x.reason_ja ?? "") + (c ? ` — ${c}` : ""); }).filter(Boolean);
    lines.push(`- ${r.filed ?? "–"}${r.type && r.type !== "Extraordinary report" ? ` (${r.type})` : ""}: ${r.reasons == null ? "could not be read" : reasons.length ? reasons.join("; ") : "reason not tagged"}`);
  }
  lines.push("");
  lines.push("Reasons are the filing's tagged reasons under EDINET's taxonomy labels; what follows a dash is read from the report's tables and headings (names as written; titles and proposals in English by a fixed table). Free text (reasons, explanations) is in the JSON as written.");
  return lines.join("\n");
}

// ---------- large shareholders ----------

type HolderRow = {
  filed: string | null; kind: string; special_regime: boolean;
  holder: { name_en: string | null; name_ja: string | null; name_romaji?: string };
  ratio_pct: number | null; ratio_previous_pct: number | null; change_pt: number | null; ratio_computed?: string;
  joint_holders: { name: string | null; ratio_pct: number | null }[];
  purpose: { categories: string[]; as_written: string | null };
  important_proposal: boolean | null;
  borrowed_funds: { any: boolean; jpy: string | null } | null;
  read: boolean;
  obligation_date?: string | null;
  reason_categories?: string[];
  corrects_doc_id?: string;
};

const KIND: Record<string, string> = { initial: "new 5% report", change: "change report", correction: "correction" };

export function largeHoldersText(b: { filings: HolderRow[]; total: number; older_not_read?: number; corrections_merged?: number }): string {
  const lines = [
    `Large shareholding reports on this company: ${b.total}${b.older_not_read ? ` (${b.older_not_read} older not read)` : ""}, newest first.${b.corrections_merged ? ` A corrected report is shown once, as corrected (${b.corrections_merged} superseded version${b.corrections_merged > 1 ? "s" : ""} left out).` : ""}`,
    "",
  ];
  for (const r of b.filings) {
    const ratio =
      r.ratio_pct == null
        ? "ratio not read"
        : r.ratio_previous_pct != null
          ? `${r.ratio_previous_pct}% → ${r.ratio_pct}% (${r.change_pt! >= 0 ? "+" : ""}${r.change_pt} pt)`
          : `${r.ratio_pct}%`;
    const extra = [
      r.obligation_date && `obligation date ${r.obligation_date}`,
      r.reason_categories?.length ? `reason: ${r.reason_categories.join(", ")}` : null,
      r.corrects_doc_id && `corrects ${r.corrects_doc_id}`,
      r.ratio_computed && "total = sum of joint holders",
      r.joint_holders.length > 1 && `${r.joint_holders.length} holders jointly`,
      r.purpose.categories.length ? `purpose: ${r.purpose.categories.join(", ")}` : r.purpose.as_written ? "purpose: see as_written" : null,
      r.important_proposal ? "important proposals: yes" : null,
      r.borrowed_funds?.any ? `borrowed funds JPY ${commas(r.borrowed_funds.jpy)}` : null,
      r.special_regime && "special (institutional) regime",
    ].filter(Boolean);
    lines.push(`- ${r.filed ?? "–"} ${KIND[r.kind] ?? r.kind}: ${name(r.holder)} ${ratio}${extra.length ? `; ${extra.join("; ")}` : ""}${r.read ? "" : " (report not read)"}`);
  }
  lines.push("");
  lines.push("Ratios are the reports' own (a joint report without a total: the holders' sum, marked). Borrowed funds = total acquisition funding − own funds. Obligation date: the date the duty to report arose (報告義務発生日); several reports may be filed the same day.");
  return lines.join("\n");
}
