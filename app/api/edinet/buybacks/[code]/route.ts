import { codeDocsRoute } from "@/lib/edinet-code-docs-route";
import { buybacksText } from "@/lib/edinet-text";
import { EDINET_PRICE_UNITS } from "@/lib/x402";
import { buybackSummary } from "@/lib/edinet-buyback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402, 0.005 USDC): one company's 自己株券買付状況報告書 (220, 訂正 230) on EDINET, newest first — the report
 * period and each section (the board-authorised program and what was bought, disposals, treasury shares held) in
 * English beside the Japanese original. The form tags no numbers: the figures are the original table's, never computed.
 */
const ymdOf = (s: string) =>
  [...s.normalize("NFKC").matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})日/g)].map((m) => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`);
const route = codeDocsRoute({
  summary: buybackSummary,
  text: buybacksText,
  path: "/api/edinet/buybacks",
  codes: ["220", "230"],
  windowDays: 180,
  maxDocuments: 3,
  units: EDINET_PRICE_UNITS.buybacks,
  pipeline: "edinet-buybacks-v2",
  description:
    "One listed Japanese company's share buybacks from its monthly buyback status reports (自己株券買付状況報告書) on EDINET, last 180 days (source: EDINET, PDL1.0): one row per resolution — resolution date, acquisition period, cap (shares and yen), shares and yen bought in each reported month, cumulative, progress (%) as filed, issued and treasury shares, and the cap as a share of issued shares (computed, marked so). All values read mechanically from the reports' fixed rows; no model. ?sections=1 returns the reports as written. No report → 404, not charged. Settled per call in USDC on Solana (exact-svm). With ?sections=1: One Japanese company's share buyback status reports (自己株券買付状況報告書) on EDINET (source: EDINET, PDL1.0), newest first (last 180 days, 3 in full, older ones listed): a one-line overview per report with its report period, and each section — the board-authorised program (shares and amount), the shares and amounts bought in the month day by day, the cumulative total and progress, disposals and treasury shares held — in English beside the Japanese original. Figures are the original table's (the form tags no numbers; nothing is computed); the English is machine-translated by Claude, marked so and checked to carry the same numbers; the Japanese prevails. No report → 404, not charged. Settled per call in USDC on Solana (exact-svm).",
  processedBy:
    "onchain-stock-data — EDINET API v2 の書類一覧（直近 180 日）から、その銘柄の自己株券買付状況報告書（220）・訂正（230）を取り出し、各書類のインライン XBRL（type=1）から、" +
    "報告期間とタグの付いた節を原文のまま（文字だけにして、表はタブ区切り）並べ、Claude で英訳したもの。この様式には数値のタグがないため、数字は原文の表のまま（計算しない）。英訳の数字は原文と照合する。",
  headline: (read) => {
    const period = read.items.find((i) => /ReportingPeriodCoverPage/.test(i.element_id))?.value ?? "";
    const d = ymdOf(period);
    return d.length >= 2 ? `Report period ${d[0]} to ${d[1]}` : "Share buyback status report";
  },
  items: (read) =>
    read.items.filter((i) => /ReportingPeriodCoverPage/.test(i.element_id)).map((i) => ({ item: i.label_en, item_ja: i.label_ja, value: i.value })),
});
export const GET = route.GET;
export const OPTIONS = route.OPTIONS;
