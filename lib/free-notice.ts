/**
 * What every free Selection answer carries (2026-12-07 redesign): when it was last updated, and that it
 * is not investment advice. Free answers never point to a paid endpoint.
 */
import type { Records } from "./company-record";

export const NOT_ADVICE =
  "For information only; not investment advice and not a recommendation to buy or sell any security. " +
  "The weekly selection is no longer being run, so the selection here may be old: check selected_on and last_updated.";

/** The newest of the given timestamps (ISO strings), or null. */
export function newest(...ts: (string | null | undefined)[]): string | null {
  const v = ts.filter((t): t is string => typeof t === "string" && t.length >= 10).sort();
  return v.length ? v[v.length - 1] : null;
}

/** When the files a company / theme answer is read from were last written. */
export function recordsUpdatedAt(rec: Records): string | null {
  return newest(
    rec.usHistory?.updated_at,
    (rec.usEvals as { updated_at?: string } | null)?.updated_at,
    rec.jpHistory?.updated_at,
    (rec.jpEvals as { updated_at?: string } | null | undefined)?.updated_at,
    (rec.themes as { updated_at?: string } | null | undefined)?.updated_at,
    (rec.earnings as { updated_at?: string } | null | undefined)?.updated_at,
    rec.financials?.updated_at,
  );
}

export const freeMeta = (last_updated: string | null) => ({ last_updated, notice: NOT_ADVICE });
