/**
 * Check each value /api/edinet/financials returns against the report's inline XBRL: the ix:nonFraction tag with
 * the same element id and context must exist, show the same value, and sit in a row whose heading is the label
 * returned, under a column whose heading is the period returned, in the table of the scope returned
 * (連結 / 提出会社). Pure.
 */
import type { IxFact } from "./edinet-ixbrl";
import type { FinancialSeries } from "./edinet-annual";

const norm = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/\((百万円|千円|円|%|人|倍|千株|株|億円|ポイント)\)/g, "")
    .replace(/\(注\d*\)|注\d+|\*\d*|※\d*/g, "")
    .replace(/又は.*?損失\(△\)|\(△損失\)|\(△\)|△/g, "")
    .replace(/\((US ?GAAP|IFRS|JMIS)\)|、?経営指標等$|、?経営指標等、|、DEI$/g, "")
    .replace(/[、,。・()「」]/g, "");

const bigrams = (s: string) => new Set([...s].slice(1).map((c, i) => s[i] + c));
function dice(a: string, b: string) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return a === b ? 1 : 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return (2 * n) / (A.size + B.size);
}

/** Does the row heading name the label? (same words, one inside the other, or mostly the same characters) */
export function labelMatches(label: string, row: string, group = ""): boolean {
  const l = norm(label);
  for (const h of [row, `${group}${row}`, group]) {
    const r = norm(h);
    if (!r || !l) continue;
    if (r.includes(l) || l.includes(r) || dice(l, r) >= 0.5) return true;
  }
  return false;
}

/** Does the column heading name the period that ends on `end` (YYYY-MM-DD), in 西暦 or 和暦? */
export function periodMatches(end: string | null, column: string): boolean {
  if (!end) return false;
  const [y, m] = end.split("-").map(Number);
  const c = column.normalize("NFKC").replace(/\s+/g, "");
  const eras: [string, number][] = [["令和", 2018], ["平成", 1988]];
  const years = [String(y), ...eras.map(([e, base]) => (y - base === 1 ? `${e}元` : `${e}${y - base}`))];
  if (years.some((yy) => new RegExp(`${yy}年0?${m}月`).test(c)) || new RegExp(`${y}/0?${m}(/|$)`).test(c)) return true;
  // An IFRS 移行日 (transition date) column: the opening balance on the day after the previous year end.
  if (/移行日/.test(c)) {
    const next = new Date(Date.UTC(y, m - 1, Number(end.split("-")[2]) + 1));
    const [ny, nm, nd] = [next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()];
    const nyears = [String(ny), ...eras.map(([e, base]) => (ny - base === 1 ? `${e}元` : `${e}${ny - base}`))];
    return nyears.some((yy) => new RegExp(`${yy}年0?${nm}月(0?${nd}日)?`).test(c));
  }
  return false;
}

/** The scope of the table a fact is in, from the text before it. */
export function tableScope(preceding: string): "consolidated" | "non_consolidated" | null {
  const p = preceding.normalize("NFKC");
  // 「当社の主要な経営指標等の推移」 (a holding company's own table, e.g. Resona) as well as 「提出会社の経営指標等」.
  // 「当社の当事業年度の前4事業年度及び当事業年度に係る主要な経営指標等の推移」 (Resona) as well as 「提出会社の経営指標等」.
  if (/提出会社|当社の[^。]{0,40}経営指標|単体|個別/.test(p)) return "non_consolidated";
  if (/連結/.test(p)) return "consolidated";
  if (/【損益計算書】|【貸借対照表】/.test(p)) return "non_consolidated";
  return null;
}

const sameValue = (a: string, b: string | null) => b != null && Number(a) === Number(b);

export interface Check {
  element_id: string;
  scope: string;
  period: string;
  period_end: string | null;
  value: string;
  label_ja: string;
  found: boolean;
  html?: { value: string | null; display: string; scale: number; unit_ref: string | null; sign: "-" | null; row_heading: string; row_group: string; column_heading: string; table_scope: string | null; table_heading?: string; file: string };
  value_ok: boolean;
  label_ok: boolean;
  period_ok: boolean;
  scope_ok: boolean;
  ok: boolean;
}

export function verifySeries(series: FinancialSeries[], facts: IxFact[]): Check[] {
  const byKey = new Map<string, IxFact[]>();
  for (const f of facts) {
    const k = `${f.name}|${f.contextRef}`;
    byKey.set(k, [...(byKey.get(k) ?? []), f]);
  }
  const out: Check[] = [];
  // A filer without consolidated statements (an investment corporation) heads its table without 連結 / 提出会社.
  const onlyParent = !series.some((s) => s.scope === "consolidated");
  const scopeOk = (f: IxFact, scope: string) => tableScope(f.preceding) === scope || (onlyParent && scope === "non_consolidated" && tableScope(f.preceding) === null);
  for (const s of series) {
    for (const v of s.values) {
      const cands = byKey.get(`${s.element_id}|${v.context_id}`) ?? [];
      const score = (f: IxFact) =>
        (sameValue(v.value, f.value) ? 8 : 0) + (labelMatches(s.label_ja, f.row_heading, f.row_group) ? 4 : 0) + (periodMatches(v.period_end, f.column_heading) ? 2 : 0) + (scopeOk(f, s.scope) ? 1 : 0);
      const f = [...cands].sort((a, b) => score(b) - score(a))[0];
      const base = { element_id: s.element_id, scope: s.scope, period: v.period, period_end: v.period_end, value: v.value, label_ja: s.label_ja };
      if (!f) {
        out.push({ ...base, found: false, value_ok: false, label_ok: false, period_ok: false, scope_ok: false, ok: false });
        continue;
      }
      const c = {
        value_ok: sameValue(v.value, f.value),
        label_ok: labelMatches(s.label_ja, f.row_heading, f.row_group),
        period_ok: periodMatches(v.period_end, f.column_heading),
        scope_ok: scopeOk(f, s.scope),
      };
      out.push({
        ...base,
        found: true,
        html: { value: f.value, display: f.display, scale: f.scale, unit_ref: f.unitRef, sign: f.sign, row_heading: f.row_heading, row_group: f.row_group, column_heading: f.column_heading, table_scope: tableScope(f.preceding), table_heading: f.preceding.slice(-120), file: f.file },
        ...c,
        ok: c.value_ok && c.label_ok && c.period_ok && c.scope_ok,
      });
    }
  }
  return out;
}

/**
 * Keep only what the report's pages confirm, worded as the report words it: each value must have its tag (same
 * element id and context) on a page, with the same value, under a column naming its period, in the table of its
 * scope. label_ja becomes the row heading the tag sits in (with the heading row above when the row alone is a
 * sub-line such as 「普通株式」), and each value carries the column heading it sits under. Everything else is
 * listed in `not_verified` instead of being returned. Pure.
 */
export function placeOnPage(series: FinancialSeries[], facts: IxFact[]) {
  const checks = verifySeries(series, facts);
  const byKey = new Map(checks.map((c) => [`${c.element_id}|${c.scope}|${c.period_end}|${c.value}`, c]));
  type Placed = FinancialSeries["values"][number] & { period_heading: string; display: string; scale: number; unit_ref: string | null; sign: "-" | null };
  const kept: (Omit<FinancialSeries, "values"> & { values: Placed[] })[] = [];
  const notVerified: { element_id: string; scope: string; period_end: string | null; value: string; reason: string[] }[] = [];
  for (const s of series) {
    const values: Placed[] = [];
    let label: string | null = null;
    for (const v of s.values) {
      const c = byKey.get(`${s.element_id}|${s.scope}|${v.period_end}|${v.value}`);
      if (!c || !c.found || !c.value_ok || !c.period_ok || !c.scope_ok) {
        const reason = !c || !c.found ? ["no tag on the report's pages"] : [
          ...(c.value_ok ? [] : ["value differs from the page"]),
          ...(c.period_ok ? [] : ["column is not this period"]),
          ...(c.scope_ok ? [] : ["table is not this scope"]),
        ];
        notVerified.push({ element_id: s.element_id, scope: s.scope, period_end: v.period_end, value: v.value, reason });
        continue;
      }
      const h = c.html!;
      label ??= h.row_group && !labelMatches(s.label_ja, h.row_heading) && labelMatches(s.label_ja, h.row_heading, h.row_group) ? `${h.row_group} ${h.row_heading}` : h.row_heading;
      values.push({ ...v, period_heading: h.column_heading, display: h.display, scale: h.scale, unit_ref: h.unit_ref, sign: h.sign });
    }
    if (values.length) kept.push({ ...s, label_ja: label ?? s.label_ja, values });
  }
  return { series: kept, not_verified: notVerified };
}
