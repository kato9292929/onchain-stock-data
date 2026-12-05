/**
 * Extraordinary reports as a list (docs/work-orders: 原本をそのまま返す → 加工したデータを返す): for each report, its
 * filing date and what it is filed for — the reason elements it tags (one per 号 of 開示府令 19 条), named by the EDINET
 * taxonomy's labels (English and Japanese). No text; ?sections=1 returns the reports as written.
 */
import { SOURCE_LABEL, EDITED_LABEL, PDL_URL } from "./edinet";
import { ESR_REASONS, DOC_TYPE_EN } from "./edinet-docs";
import type { SummaryContext } from "./edinet-code-docs-route";

const MAX_READS = 10;
const pdf = (id: string) => `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${encodeURIComponent(id)}.pdf`;

export const ESR_PROCESSED_BY =
  "onchain-stock-data — EDINET の書類一覧（直近 365 日）から、その銘柄の臨時報告書（180）と訂正（190）を集め（投資信託など特定有価証券の様式は除く）、" +
  "各書類のインライン XBRL にどの提出事由の要素（開示府令 19 条の号ごと）があるかを読み、事由の名前をタクソノミのラベル（英語・日本語）で並べたもの。本文は返さない。モデルは使っていない。";

export async function esrSummary(ctx: SummaryContext) {
  const docs = ctx.docs.slice(0, MAX_READS);
  const read = await ctx.readMany(docs);
  return {
    company: ctx.company,
    reports: docs.map((d) => {
      const r = read.get(d.doc_id);
      return {
        filed: d.submit_datetime?.slice(0, 10) ?? null,
        type: DOC_TYPE_EN[d.doc_type_code ?? ""] ?? null,
        reasons: r
          ? r.sections
              .filter((s) => ESR_REASONS.has(s.element_id.split(":").pop() ?? ""))
              .map((s) => ({ reason: s.label_en, reason_ja: s.label_ja }))
          : null,
        doc_id: d.doc_id,
      };
    }),
    ...(ctx.docs.length > docs.length
      ? { older: ctx.docs.slice(docs.length).map((d) => ({ filed: d.submit_datetime?.slice(0, 10) ?? null, type: DOC_TYPE_EN[d.doc_type_code ?? ""] ?? null, doc_id: d.doc_id })) }
      : {}),
    source: {
      provider: "EDINET (Financial Services Agency, Japan)",
      attribution: SOURCE_LABEL,
      terms: PDL_URL,
      edited: EDITED_LABEL,
      processed_by: ESR_PROCESSED_BY,
      pipeline: "edinet-extraordinary-v3",
      reasons: "reason: the EDINET taxonomy's English label of the reason element; reason_ja: its Japanese label. null: the report could not be read.",
      urls: Object.fromEntries(docs.map((d) => [d.doc_id, pdf(d.doc_id)])),
      sections: `/api/edinet/extraordinary/${ctx.code}?sections=1 returns the reports' sections as written (same price)`,
    },
  };
}
