/**
 * Extraordinary reports as a list (docs/work-orders: 原本をそのまま返す → 加工したデータを返す): for each report, its
 * filing date and what it is filed for — the reason elements it tags (one per 号 of 開示府令 19 条), named by the EDINET
 * taxonomy's labels (English and Japanese). No text; ?sections=1 returns the reports as written.
 */
import { SOURCE_LABEL, EDITED_LABEL, PDL_URL } from "./edinet";
import { ESR_REASONS, DOC_TYPE_EN } from "./edinet-docs";
import type { SummaryContext } from "./edinet-code-docs-route";
import { reasonContents } from "./edinet-esr-contents";

const MAX_READS = 10;
const pdf = (id: string) => `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${encodeURIComponent(id)}.pdf`;

export const ESR_PROCESSED_BY =
  "onchain-stock-data — EDINET の書類一覧（直近 365 日）から、その銘柄の臨時報告書（180）と訂正（190）を集め（投資信託など特定有価証券の様式は除く）、" +
  "各書類のインライン XBRL にどの提出事由の要素（開示府令 19 条の号ごと）があるかを読み、事由の名前をタクソノミのラベル（英語・日本語）で並べたもの。" +
  "代表者の異動・株主総会の決議・主要株主／親会社の異動・監査人の異動・重要な事象は、その節の表と見出しから中身（氏名、役職、日付、議案ごとの賛否と賛成率、異動前後の割合、影響額）を機械で読む（contents）。氏名と理由・説明の文は原文のまま。役職と議案名の英語は固定の対訳表。モデルは使っていない。";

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
              .map((s) => {
                const contents = reasonContents(s.element_id.split(":").pop() ?? "", s.text);
                return { reason: s.label_en, reason_ja: s.label_ja, ...(contents ? { contents } : {}) };
              })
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
      pipeline: "edinet-extraordinary-v4",
      reasons: "reason: the EDINET taxonomy's English label of the reason element; reason_ja: its Japanese label. null: the report could not be read.",
      urls: Object.fromEntries(docs.map((d) => [d.doc_id, pdf(d.doc_id)])),
      sections: `/api/edinet/extraordinary/${ctx.code}?sections=1 returns the reports' sections as written (same price)`,
    },
  };
}
