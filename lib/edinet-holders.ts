/**
 * Large shareholders of one company (company digest, section 4): every 大量保有報告書 / 変更報告書 / 訂正 filed on it
 * in the last 365 days, newest first, read from each report's XBRL (lib/edinet.ts parseLargeHoldingXbrl). Ratios are
 * the reports' own; a joint filing without a total shows the holders' sum, marked computed. No model.
 */
import { getLargeHoldings, SOURCE_LABEL, EDITED_LABEL, PDL_URL } from "./edinet";
import type { CodeList } from "./edinet-codelist";
import { fillName, readingRomaji, type Party } from "./edinet-names";

export const HOLDERS_WINDOW_DAYS = 365;
const DETAIL = 12;

/** The 保有目的 as written, in fixed English categories (several may apply). Pure. */
export function purposeCategories(text: string | null): string[] {
  if (!text) return [];
  const t = text.normalize("NFKC");
  const out: string[] = [];
  if (/純投資/.test(t)) out.push("pure investment");
  if (/政策投資|政策保有/.test(t)) out.push("strategic (policy) holding");
  if (/重要提案行為/.test(t) && !/重要提案行為等?を行う(予定|こと)はない|重要提案行為等?は行わない/.test(t)) out.push("may make important proposals");
  if (/経営(への)?参加|経営参画/.test(t)) out.push("management participation");
  if (/支配/.test(t)) out.push("control");
  if (/投資一任/.test(t)) out.push("discretionary investment management");
  if (/担保/.test(t)) out.push("as collateral");
  return out;
}

const none = (t: string | null | undefined) => !t || /^(該当事項)?(は)?(なし|ありません)。?$|^該当なし/.test(t.normalize("NFKC").trim());

export async function largeShareholders(code: string, names: CodeList | null) {
  const issuer = [...(names?.entries?.entries() ?? [])].find(([, e]) => e.code === code)?.[0] ?? null;
  const lh = await getLargeHoldings(code, HOLDERS_WINDOW_DAYS, { issuerEdinet: issuer, detailLimit: DETAIL });
  if (!lh.filings.length) return null;
  const rows = await Promise.all(
    lh.filings.slice(0, DETAIL).map(async (f) => {
      const h = f.holding ?? null;
      const holder: Party = { name_en: null, name_ja: f.holder_name, code: null, edinet_code: f.holder_edinet_code };
      const entry = f.holder_edinet_code ? names?.entries?.get(f.holder_edinet_code) : null;
      holder.name_en = entry?.name_en ?? h?.filer_name_en ?? null;
      if (holder.name_en && !entry?.name_en) holder.name_en_source = "the English name the report gives for its filer";
      holder.code = entry?.code ?? null;
      await fillName(holder, names);
      delete holder.edinet_code;
      const filers = h?.holders ?? [];
      const purpose = filers[0]?.purpose ?? null;
      const borrowed = filers.reduce((a, x) => a + (x.borrowed_jpy && x.borrowed_jpy > 0 ? x.borrowed_jpy : 0), 0);
      return {
        filed: f.submit_datetime?.slice(0, 10) ?? null,
        kind: f.kind,
        special_regime: f.special_exemption,
        holder,
        ratio_pct: h?.ratio_pct ?? null,
        ratio_previous_pct: h?.ratio_last_report_pct ?? null,
        change_pt: h?.change_pt ?? null,
        ...(h?.total_computed ? { ratio_computed: "sum of the holders' ratios (the report shows no total)" } : {}),
        joint_holders: filers.length > 1 ? filers.map((x) => ({ name: x.name, role: x.role, ratio_pct: x.ratio_pct })) : [],
        purpose: { categories: purposeCategories(purpose), as_written: purpose },
        important_proposal: filers.length ? filers.some((x) => !none(x.important_proposal)) : null,
        borrowed_funds: filers.length ? { any: borrowed > 0, jpy: borrowed > 0 ? String(borrowed) : null, computed: true, formula: "total acquisition funding − own funds, per holder, summed" } : null,
        reason: h?.reason ?? null,
        obligation_date: h?.filing_requirement_date ?? null,
        read: !!h,
        doc_id: f.doc_id,
        url: `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${encodeURIComponent(f.doc_id)}.pdf`,
      };
    }),
  );
  return {
    window_days: HOLDERS_WINDOW_DAYS,
    total: lh.filings.length,
    filings: rows,
    ...(lh.filings.length > rows.length ? { older_not_read: lh.filings.length - rows.length } : {}),
    // The older reports by list only (filed, kind, filer): not read, so no ratios.
    older: lh.filings.slice(DETAIL).map((f) => {
      const e = f.holder_edinet_code ? names?.entries?.get(f.holder_edinet_code) : null;
      return {
        filed: f.submit_datetime?.slice(0, 10) ?? null,
        kind: f.kind,
        holder: { name_en: e?.name_en ?? null, name_ja: f.holder_name, ...(e?.name_en || !e?.yomi ? {} : { name_romaji: readingRomaji(e.yomi) }) },
        doc_id: f.doc_id,
      };
    }),
    source: {
      provider: "EDINET (Financial Services Agency, Japan)",
      attribution: SOURCE_LABEL,
      terms: PDL_URL,
      edited: EDITED_LABEL,
      processed_by:
        "onchain-stock-data — EDINET の書類一覧（直近 365 日）から、その銘柄が発行者の大量保有報告書・変更報告書・訂正（350・360）を集め、新しい 12 件の XBRL から保有割合（今回・前回）、保有者ごとの割合、保有目的、重要提案行為等、取得資金（合計・自己資金）を機械で読んだもの。総括表の合計がない共同保有の報告書は保有者の割合を足した値（計算と明記）。借入額は取得資金合計 − 自己資金（計算）。モデルは使っていない。",
      pipeline: "edinet-large-holders-v1",
    },
  };
}
