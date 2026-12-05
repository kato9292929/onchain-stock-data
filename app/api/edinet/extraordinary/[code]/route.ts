import { codeDocsRoute } from "@/lib/edinet-code-docs-route";
import { EDINET_PRICE_UNITS } from "@/lib/x402";
import { ESR_REASONS } from "@/lib/edinet-docs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402, 0.005 USDC): one company's 臨時報告書 (180) and 訂正臨時報告書 (190) on EDINET. For each, the 提出事由 —
 * which of the form's reasons it files under (代表取締役の異動, 主要株主の異動, 吸収合併の決定 …), known from the
 * element it tags, with the EDINET taxonomy's Japanese and English names — and every section it tags, as written.
 */
const route = codeDocsRoute({
  path: "/api/edinet/extraordinary",
  windowDays: 365,
  maxDocuments: 10,
  codes: ["180", "190"],
  units: EDINET_PRICE_UNITS.extraordinary,
  pipeline: "edinet-extraordinary-v1",
  description:
    "One company's extraordinary reports (臨時報告書, and corrections) on EDINET (source: EDINET, PDL1.0): for each, the company (English name from EDINET's code list), the reasons it is filed under — known from the XBRL element of each section (change of representative director, change of major shareholder, merger, acquisition of a subsidiary, …), with the EDINET taxonomy's Japanese and English names — and every tagged section as written (plain text, nothing summarized or translated). No such document in the last 365 days → 404, not charged. A section over 30,000 characters is not cut: it is listed with its length and fetched whole with ?doc_id=&section= at the same price. Settled per call in USDC on Solana (exact-svm).",
  processedBy:
    "onchain-stock-data — EDINET API v2 の書類一覧（直近 365 日）からその銘柄の臨時報告書（180）・訂正臨時報告書（190）を取り出し、各書類のインライン XBRL（type=1）から、" +
    "タグの付いた節を原文のまま（文字だけにして、表はタブ区切り）並べたもの。提出事由は、節の要素がどの事由の要素かで決める（要約・翻訳・推測はしない）。",
  shape: (read) => {
    const reasons = read.sections.filter((s) => ESR_REASONS.has(s.element_id.split(":").pop() ?? ""));
    return {
      reasons: reasons.map(({ element_id, label_ja, label_en }) => ({ element_id, label_ja, label_en })),
      sections: read.sections,
      ...(read.numbers.length ? { numbers: read.numbers } : {}),
    };
  },
});
export const GET = route.GET;
export const OPTIONS = route.OPTIONS;
