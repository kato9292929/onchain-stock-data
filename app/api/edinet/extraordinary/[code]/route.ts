import { codeDocsRoute } from "@/lib/edinet-code-docs-route";
import { extraordinaryText } from "@/lib/edinet-text";
import { EDINET_PRICE_UNITS } from "@/lib/x402";
import { esrSummary } from "@/lib/edinet-esr";
import { ESR_REASONS, DOC_TYPE_EN } from "@/lib/edinet-docs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402, 0.005 USDC): one listed company's 臨時報告書 (180, 訂正 190) on EDINET, newest first — what each is filed
 * for (the reason elements it tags, named by the EDINET taxonomy's English labels) and each section in English beside the
 * Japanese original. Investment trusts' reports are not returned. lib/edinet-code-docs-route.ts.
 */
const route = codeDocsRoute({
  summary: esrSummary,
  text: extraordinaryText,
  path: "/api/edinet/extraordinary",
  codes: ["180", "190"],
  windowDays: 365,
  maxDocuments: 5,
  excludeFunds: true,
  units: EDINET_PRICE_UNITS.extraordinary,
  pipeline: "edinet-extraordinary-v2",
  description:
    "One listed Japanese company's extraordinary reports (臨時報告書) on EDINET, last 365 days (source: EDINET, PDL1.0), as a list: filing date and what each is filed for — change of representative director, change of major shareholder, merger, acquisition of a subsidiary, results of a shareholders' meeting, … (the reason elements it tags, by the EDINET taxonomy's English and Japanese labels). No text by default; ?sections=1 returns the reports as written. Investment trusts' reports are not included. No report → 404, not charged. Settled per call in USDC on Solana (exact-svm). With ?sections=1: one listed Japanese company's extraordinary reports (臨時報告書) on EDINET (source: EDINET, PDL1.0), newest first (last 365 days, 5 in full, older ones listed): a one-line overview per report, what it is filed for — change of representative director, change of major shareholder, merger, acquisition of a subsidiary, results of a shareholders' meeting, … (the EDINET taxonomy's English names) — and each section in English beside the Japanese original. The English is machine-translated by Claude and marked so; numbers are the original's (a section whose English does not carry the same numbers is returned in Japanese only); the Japanese prevails. Long sections come page by page. Investment trusts' reports are not included. No report → 404, not charged. Settled per call in USDC on Solana (exact-svm).",
  processedBy:
    "onchain-stock-data — EDINET API v2 の書類一覧（直近 365 日）から、その銘柄の臨時報告書（180）・訂正臨時報告書（190）を取り出し（投資信託など特定有価証券の様式は除く）、" +
    "各書類のインライン XBRL（type=1）から、タグの付いた節を原文のまま（文字だけにして、表はタブ区切り）並べ、Claude で英訳したもの。提出事由は、節の要素がどの事由の要素かで決め、名前はタクソノミの英語ラベル。英訳の数字は原文と照合する。",
  headline: (read, doc) => {
    const reasons = read.sections.filter((s) => ESR_REASONS.has(s.element_id.split(":").pop() ?? "")).map((s) => s.label_en ?? s.label_ja);
    return reasons.length ? reasons.join("; ") : DOC_TYPE_EN[doc.doc_type_code ?? ""] ?? "Extraordinary report";
  },
});
export const GET = route.GET;
export const OPTIONS = route.OPTIONS;
