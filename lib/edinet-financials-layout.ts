/**
 * /api/edinet/financials laid out to be read in a chat: one row per item and scope, one column per fiscal year
 * ("FY2026/3"), the value as the report's own table shows it with its unit (百万円 → "JPY mn"), and the raw value
 * beside it. Element ids, contexts and column headings — what a check needs — go to `source`, not into the rows.
 * The values are only those placeOnPage (lib/edinet-verify.ts) confirmed on the report's pages. Pure.
 */
import type { placeOnPage } from "./edinet-verify";

type Placed = ReturnType<typeof placeOnPage>["series"][number];

/** "2026-03-31" → "FY2026/3". */
export const fyLabel = (end: string | null) => {
  if (!end) return "?";
  const [y, m] = end.split("-").map(Number);
  return `FY${y}/${m}`;
};

/** The unit of a value as the report's table shows it, in English with the Japanese unit. */
export function unitLabel(unitRef: string | null, scale: number, elementId: string): string {
  const u = (unitRef ?? "").toLowerCase();
  if (u === "jpy") return ({ 0: "JPY (円)", 3: "JPY thousands (千円)", 6: "JPY mn (百万円)", 8: "JPY 100 mn (億円)" } as Record<number, string>)[scale] ?? `JPY ×10^${scale}`;
  if (u === "jpypershares") return "JPY per share (円)";
  if (u === "shares") return scale === 3 ? "thousand shares (千株)" : scale === 0 ? "shares (株)" : `shares ×10^${scale}`;
  if (u === "pure") {
    if (scale === -2) return "% (％)";
    if (/PriceEarningsRatio/.test(elementId)) return "times (倍)";
    if (/NumberOf(Employees|Employee)|Workers/.test(elementId)) return "persons (人)";
    return "ratio";
  }
  return unitRef ?? "";
}

const scopeLabel = (s: string) => (s === "consolidated" ? "Consolidated" : "Parent company");

export function chatRows(series: Placed[]) {
  return series.map((s) => {
    const v0 = s.values[0];
    const values: Record<string, string> = {};
    const raw: Record<string, string> = {};
    for (const v of s.values) {
      const fy = fyLabel(v.period_end);
      values[fy] = `${v.sign === "-" ? "-" : ""}${v.display}`;
      raw[fy] = v.value;
    }
    return {
      item: s.label_en ?? s.label_ja,
      item_ja: s.label_ja,
      scope: scopeLabel(s.scope),
      unit: unitLabel(v0?.unit_ref ?? s.unit_id, v0?.scale ?? 0, s.element_id),
      values,
      values_raw: raw,
    };
  });
}

/** What a reader needs to check each row: element id, and per year the context and the column heading. */
export function sourceRows(series: Placed[]) {
  return series.map((s) => ({
    item: s.label_en ?? s.label_ja,
    scope: scopeLabel(s.scope),
    element_id: s.element_id,
    ...(s.extension ? { extension: true } : {}),
    // Period → the XBRL context of the value (period ends and column headings: sourceColumns, once).
    contexts: Object.fromEntries(s.values.map((v) => [fyLabel(v.period_end), v.context_id])),
  }));
}

/** Each period once: its end date and the column heading(s) the report puts over it. Pure. */
export function sourceColumns(series: Placed[]) {
  const out: Record<string, { period_end: string | null; column_heading: string[] }> = {};
  for (const s of series)
    for (const v of s.values) {
      const c = (out[fyLabel(v.period_end)] ??= { period_end: v.period_end, column_heading: [] });
      if (v.period_heading && !c.column_heading.includes(v.period_heading)) c.column_heading.push(v.period_heading);
    }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
