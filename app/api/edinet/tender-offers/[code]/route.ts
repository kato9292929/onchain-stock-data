import { codeDocsRoute } from "@/lib/edinet-code-docs-route";
import { EDINET_PRICE_UNITS } from "@/lib/x402";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402, 0.01 USDC): one company's 公開買付 documents on EDINET — 公開買付届出書 (240) and 訂正 (250), 撤回届出書 (260),
 * 公開買付報告書 (270) and 訂正 (280), 意見表明報告書 (290) and 訂正 (300), 対質問回答報告書 (310) and 訂正 (320) — each
 * with its subject company, the numbers it tags (voting rights to be bought, holding ratio after the offer) and dates,
 * and its sections as written (purpose, price, period, number to be bought, terms, the subject company's opinion …).
 */
const KEEP_ITEMS = /DocumentTitleCoverPage|FilingDateCoverPage|BaseDate/;
const route = codeDocsRoute({
  path: "/api/edinet/tender-offers",
  windowDays: 365,
  maxDocuments: 10,
  asSubject: true,
  codes: ["240", "250", "260", "270", "280", "290", "300", "310", "320"],
  units: EDINET_PRICE_UNITS.tender_offers,
  pipeline: "edinet-tender-offers-v1",
  description:
    "One company's tender offer documents on EDINET (source: EDINET, PDL1.0), as the offeror or as the subject company — registration statements and corrections, withdrawals, result reports, the subject company's opinion reports and answers to questions — each with the offeror and the subject company (English names from EDINET's code list), the numbers the form tags (voting rights to be bought, holding ratio after the offer) with their row and column headings, base dates, and every tagged section as written: purpose, offer price, offer period, number of shares to be bought, terms of withdrawal, the subject company's opinion and its reasons (plain text, nothing summarized, translated or inferred). No such document in the last 365 days → 404, not charged. A section over 30,000 characters is not cut: it is listed with its length and fetched whole with ?doc_id=&section= at the same price. Settled per call in USDC on Solana (exact-svm).",
  processedBy:
    "onchain-stock-data — EDINET API v2 の書類一覧（直近 365 日）からその銘柄の公開買付関係の書類（240〜320）を取り出し、各書類のインライン XBRL（type=1）から、" +
    "タグの付いた数値（議決権の数・買付後の所有割合など、表の行と列の見出しつき）と基準日、タグの付いた節（買付けの目的・価格・期間・予定数・撤回の条件・意見の内容など）を" +
    "原文のまま（文字だけにして、表はタブ区切り）並べたもの。価格・期間・意見はこの様式では数値や区分のタグがないため、原文の欄のまま返す（要約・翻訳・推測はしない）。",
  shape: (read) => ({
    items: read.items.filter((i) => KEEP_ITEMS.test(i.element_id)),
    numbers: read.numbers,
    sections: read.sections,
  }),
});
export const GET = route.GET;
export const OPTIONS = route.OPTIONS;
