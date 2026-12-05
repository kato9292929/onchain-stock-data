import { codeDocsRoute } from "@/lib/edinet-code-docs-route";
import { EDINET_PRICE_UNITS } from "@/lib/x402";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402, 0.005 USDC): one company's 自己株券買付状況報告書 (220) and corrections (230) on EDINET, each with its
 * reporting period and its sections as written — 取締役会決議による取得の状況 (the program and what was bought),
 * 処理状況, 保有状況. The form tags no numbers: the figures are in those sections' tables, returned as they are.
 */
const KEEP_ITEMS = /DocumentTitleCoverPage|ReportingPeriodCoverPage|FilingDateCoverPage/;
const route = codeDocsRoute({
  path: "/api/edinet/buybacks",
  windowDays: 180,
  maxDocuments: 8,
  codes: ["220", "230"],
  units: EDINET_PRICE_UNITS.buybacks,
  pipeline: "edinet-buybacks-v1",
  description:
    "One company's share buyback status reports (自己株券買付状況報告書, and corrections) on EDINET (source: EDINET, PDL1.0): for each, the company (English name from EDINET's code list), the reporting period, and its sections as written — acquisition under the board resolution (the authorised program and the shares and amounts bought), disposals, and treasury shares held — as plain text with tables as tab-separated lines. The form tags no numbers, so the figures are returned as the report's tables show them; nothing is computed. No such document in the last 180 days → 404, not charged. A section over 30,000 characters is not cut: it is listed with its length and fetched whole with ?doc_id=&section= at the same price. Settled per call in USDC on Solana (exact-svm).",
  processedBy:
    "onchain-stock-data — EDINET API v2 の書類一覧（直近 180 日）からその銘柄の自己株券買付状況報告書（220）・訂正（230）を取り出し、各書類のインライン XBRL（type=1）から、" +
    "報告期間とタグの付いた節（取締役会決議による取得の状況・処理状況・保有状況など）を原文のまま（文字だけにして、表はタブ区切り）並べたもの。この様式には数値のタグがないため、数字は表のまま返し、計算しない。",
  shape: (read) => ({
    items: read.items.filter((i) => KEEP_ITEMS.test(i.element_id)),
    sections: read.sections,
  }),
});
export const GET = route.GET;
export const OPTIONS = route.OPTIONS;
