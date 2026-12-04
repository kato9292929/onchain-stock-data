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
  return years.some((yy) => new RegExp(`${yy}年0?${m}月`).test(c)) || new RegExp(`${y}/0?${m}(/|$)`).test(c);
}

/** The scope of the table a fact is in, from the text before it. */
export function tableScope(preceding: string): "consolidated" | "non_consolidated" | null {
  const p = preceding.normalize("NFKC");
  if (/提出会社|当社の経営指標|単体|個別/.test(p)) return "non_consolidated";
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
  html?: { value: string | null; display: string; row_heading: string; row_group: string; column_heading: string; table_scope: string | null; file: string };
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
  for (const s of series) {
    for (const v of s.values) {
      const cands = byKey.get(`${s.element_id}|${v.context_id}`) ?? [];
      const score = (f: IxFact) =>
        (sameValue(v.value, f.value) ? 8 : 0) + (labelMatches(s.label_ja, f.row_heading, f.row_group) ? 4 : 0) + (periodMatches(v.period_end, f.column_heading) ? 2 : 0) + (tableScope(f.preceding) === s.scope ? 1 : 0);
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
        scope_ok: tableScope(f.preceding) === s.scope,
      };
      out.push({
        ...base,
        found: true,
        html: { value: f.value, display: f.display, row_heading: f.row_heading, row_group: f.row_group, column_heading: f.column_heading, table_scope: tableScope(f.preceding), file: f.file },
        ...c,
        ok: c.value_ok && c.label_ok && c.period_ok && c.scope_ok,
      });
    }
  }
  return out;
}
