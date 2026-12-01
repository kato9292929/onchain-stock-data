/**
 * Large-holding signals: of one day's 大量保有報告書 / 変更報告書 / 訂正報告書 (EDINET 350 / 360), only the filings a
 * trader acts on, each with the reason it was kept.
 *
 * Left out:
 *  - 特例報告 (特例対象株券等, 金商法 27 条の 26): the lighter, periodic regime of brokers and asset managers. Told
 *    apart by the document list's description (the existing `special_exemption` mark) and by the report's 根拠条文.
 *  - A dealer's inventory: a purpose of holding naming 商品在庫 / 証券業務 (the words are in RULES and in every response).
 *
 * Kept (any of):
 *  - new_5pct       a 大量保有報告書 (first time over 5%)
 *  - purpose_flag   a purpose naming one of RULES.flag_purpose (非公開化, 公開買付, …), or 重要提案行為 other than "none"
 *  - big_increase   a 変更報告書 whose ratio rose by RULES.big_increase_pt points or more
 *  - crossed_10pct  from under 10% at the last report to 10% or more now
 *
 * The word lists are data, not guesses: each one is checked against real filings and the counts are in the PR.
 * Everything here is pure; lib/edinet.ts fetches the lists and the XBRL.
 */
import type { LargeHoldingDetail, LargeHoldingKind } from "./edinet";

export type SignalReason = "new_5pct" | "purpose_flag" | "big_increase" | "crossed_10pct";
export type ExcludeReason = "special_exemption" | "dealer_inventory";

export const RULES = {
  /** A description in the document list marking the special regime (the existing `special_exemption`). */
  special_description: ["特例対象株券等"],
  /** 根拠条文 (ClauseOfStipulationCoverPage) of the special regime: 法第27条の26. */
  special_clause: ["27条の26"],
  /**
   * A purpose of holding that marks a dealer's inventory. From 83 holder rows of 33 real reports (13 companies,
   * bought 2026-12-01): 商品在庫 10, ディーリング 3, レンディング 3; 証券業務 appeared only inside 「証券業務に係る商品在庫」.
   */
  inventory_purpose: ["商品在庫", "証券業務", "ディーリング", "レンディング"],
  /**
   * purpose_flag: a 保有目的 naming any of these. From the same 83 rows, where each word appeared: 非公開化 3,
   * 公開買付 2, コーポレートガバナンス 2, 企業価値 2, 重要提案行為 1, 資本業務提携 1, 経営参加 4. The other purposes
   * (asset managers' 資産運用 / 投資一任 / 信託財産の運用 ≈30, founders' and officers' 安定株主 13, 純投資 4, 政策投資 2)
   * are not flagged: they are how holdings are usually described, not news.
   */
  flag_purpose: ["非公開化", "公開買付", "コーポレートガバナンス", "企業価値", "重要提案行為", "資本業務提携", "経営参加"],
  /** 経営参加 next to this is a founder's holding company (「…経営参加を助成し、安定株主として…」): not flagged. */
  flag_unless: { 経営参加: ["安定株主"] } as Record<string, readonly string[]>,
  /**
   * 重要提案行為 written as "none" (compared after removing spaces and a trailing 。): 「該当事項なし」 and the FSA's
   * 2026 sample instance's 「該当事項はありません」. Extended only from real filings.
   */
  no_proposal: ["該当事項なし", "該当事項はありません"],
  /**
   * Other ways real filings write "none" (5 days bought 2026-12-01, holder rows): 該当なし 16, 該当事項無し 4,
   * 該当事項無 3, 該当ありません 3, 該当無し 2, 該当事項ありません 1, 特にありません 1, and the typo 該等事項はありません 1.
   * 「上記（２）保有目的に記載のとおり」 only points at the purpose, which is judged on its own words.
   */
  no_proposal_pattern: /^(?:(?:該当|該等)(?:事項)?(?:は)?(?:なし|無し|無|ありません|有りません|ございません)|特に(?:なし|ありません)|なし|無し)$/,
  see_purpose_pattern: /保有目的.*記載の(?:とおり|通り)/,
  big_increase_pt: 2,
  crossed_pct: 10,
} as const;

const squash = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").replace(/[。．.]+$/, "");
const hasAny = (s: string | null | undefined, words: readonly string[]) => !!s && words.some((w) => s.normalize("NFKC").includes(w.normalize("NFKC")));

/** Whether an important-proposal text says there is none. A missing value (null) is "none" too. */
export function isNoProposal(v: string | null | undefined): boolean {
  if (v == null) return true;
  const t = squash(v);
  return (
    t === "" ||
    /^[-－‐―ー]+$/.test(t) ||
    RULES.no_proposal.some((w) => t === squash(w)) ||
    RULES.no_proposal_pattern.test(t) ||
    RULES.see_purpose_pattern.test(t)
  );
}

/** The flag words a purpose of holding names (RULES.flag_purpose, minus each word's exceptions). Pure. */
export function flagWords(v: string | null | undefined): string[] {
  if (!v) return [];
  const t = v.normalize("NFKC");
  return RULES.flag_purpose.filter((w) => t.includes(w.normalize("NFKC")) && !hasAny(t, RULES.flag_unless[w] ?? []));
}

export interface SignalInput {
  kind: LargeHoldingKind;
  doc_description: string | null;
  /** 根拠条文 from the XBRL cover page; null when the report could not be read. */
  clause: string | null;
  /**
   * On a 訂正報告書: 根拠条文 of the report it corrects (read through parentDocID). A correction's own cover cites
   * 法第27条の25第3項 whichever regime it corrects, so a correction is judged by its original.
   */
  original_clause?: string | null;
  holding: LargeHoldingDetail | null;
}

export type SpecialBasis = "description" | "clause" | "original_clause";

/**
 * What marks a filing as a 特例報告, or null. A correction is judged by the report it corrects when that one could
 * be read; otherwise by its own XBRL 根拠条文 (only 27条の26 counts, never the correction's own 27条の25第3項). Pure.
 */
export function specialBasis(f: SignalInput): SpecialBasis | null {
  if (hasAny(f.doc_description, RULES.special_description)) return "description";
  if (f.kind === "correction" && f.original_clause != null) return hasAny(f.original_clause, RULES.special_clause) ? "original_clause" : null;
  if (hasAny(f.clause, RULES.special_clause)) return "clause";
  return null;
}

/** Why a filing is left out, or null when it is evaluated. Pure. */
export function excludeReason(f: SignalInput): ExcludeReason | null {
  if (specialBasis(f)) return "special_exemption";
  if (f.holding?.holders.some((h) => hasAny(h.purpose, RULES.inventory_purpose))) return "dealer_inventory";
  return null;
}

/** The reasons a filing is a signal ([] when it is not). Pure. */
export function signalReasons(f: SignalInput): SignalReason[] {
  const out: SignalReason[] = [];
  const h = f.holding;
  if (f.kind === "initial") out.push("new_5pct");
  if (h && h.holders.some((x) => flagWords(x.purpose).length > 0 || !isNoProposal(x.important_proposal))) out.push("purpose_flag");
  if (f.kind === "change" && h?.change_pt != null && h.change_pt >= RULES.big_increase_pt) out.push("big_increase");
  if (h?.ratio_last_report_pct != null && h.ratio_pct != null && h.ratio_last_report_pct < RULES.crossed_pct && h.ratio_pct >= RULES.crossed_pct) {
    out.push("crossed_10pct");
  }
  return out;
}

/** The rules as returned in every response, so a buyer can see what was kept and left out. */
export function rulesOut() {
  return {
    excluded: {
      special_exemption: `document list description contains ${RULES.special_description.join(" / ")}, or 根拠条文 contains ${RULES.special_clause.join(" / ")} (特例報告, 金商法 27 条の 26); a 訂正報告書 by the 根拠条文 of the report it corrects (parentDocID) when that can be read`,
      dealer_inventory: `a holder's 保有目的 contains ${RULES.inventory_purpose.join(" / ")}`,
    },
    kept: {
      new_5pct: "大量保有報告書 (initial: first time over 5%)",
      purpose_flag: `a holder's 保有目的 names any of ${RULES.flag_purpose.join(" / ")} (経営参加 not when next to 安定株主), or its 重要提案行為 is filled in with something other than "none" (${RULES.no_proposal.map((w) => `「${w}」`).join(" ")}, 該当なし / 該当事項無し / 該当ありません / 特にありません and the like; blank, and 「上記（２）保有目的に記載のとおり」, count as none)`,
      big_increase: `変更報告書 with the ratio up ${RULES.big_increase_pt} points or more`,
      crossed_10pct: `under ${RULES.crossed_pct}% at the last report, ${RULES.crossed_pct}% or more now`,
    },
  };
}
