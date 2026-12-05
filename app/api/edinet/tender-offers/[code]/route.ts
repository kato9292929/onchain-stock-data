import { codeDocsRoute } from "@/lib/edinet-code-docs-route";
import { tenderOffersText } from "@/lib/edinet-text";
import { EDINET_PRICE_UNITS } from "@/lib/x402";
import { DOC_TYPE_EN } from "@/lib/edinet-docs";
import { nameEn } from "@/lib/edinet-codelist";
import { tobSummary } from "@/lib/edinet-tob";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * PAID (x402, 0.01 USDC): one card per tender offer of a company (lib/edinet-tob.ts) — offeror, subject, purpose, price,
 * period and its changes, planned / minimum / maximum, ownership after, the subject's opinion, the result. With
 * ?sections=1, the documents as written (below).
 *
 * The tender offer documents of one company — as the offeror or as the subject company — on
 * EDINET, newest first: the numbers the form tags (voting rights to be bought, holding ratio after the offer) as the
 * report displays them, and each section (purpose, price, period, number to be bought, terms, the subject company's
 * opinion …) in English beside the Japanese original. Long sections (a purpose can run past 100,000 characters) page by page.
 */
const OFFEROR_SIDE = ["240", "250", "260", "270", "280"];
const route = codeDocsRoute({
  summary: tobSummary,
  text: tenderOffersText,
  path: "/api/edinet/tender-offers",
  codes: ["240", "250", "260", "270", "280", "290", "300", "310", "320"],
  windowDays: 365,
  maxDocuments: 5,
  asSubject: true,
  units: EDINET_PRICE_UNITS.tender_offers,
  pipeline: "edinet-tender-offers-v2",
  description:
    "One card per tender offer involving a Japanese company (as offeror or subject) on EDINET, last 365 days (source: EDINET, PDL1.0): offeror and subject, purpose, offer price per share or unit (JPY), offer period and how its end moved with each amendment, shares to be bought (planned / minimum / maximum), ownership after the offer, the subject company's opinion (support / oppose / neutral; tendering recommended or left to holders, read from the filing's fixed wording) and the result (succeeded / failed, shares tendered and bought). All values read mechanically from the filings' fixed rows; no model. ?sections=1: the documents as written instead. No document → 404, not charged. Settled per call in USDC on Solana (exact-svm). Was: the tender offer documents of one Japanese company, as the offeror or as the subject company, on EDINET (source: EDINET, PDL1.0), newest first (last 365 days, 5 in full, older ones listed): registration statements, withdrawals, result reports, the subject company's position statements and answers to questions. A one-line overview per document (offeror → subject), the numbers the form tags (voting rights to be bought, holding ratio after the offer) as the report displays them, and each section — purpose, offer price, offer period, number of shares to be bought, terms of withdrawal, the subject company's opinion and its reasons — in English beside the Japanese original. The English is machine-translated by Claude, marked so and checked to carry the same numbers; the Japanese prevails. Long sections come page by page. No document → 404, not charged. Settled per call in USDC on Solana (exact-svm).",
  processedBy:
    "onchain-stock-data — EDINET API v2 の書類一覧（直近 365 日）から、その銘柄が買付者または対象会社になっている公開買付の書類（240〜320）を取り出し、各書類のインライン XBRL（type=1）から、" +
    "タグの付いた数値（原本の表示のまま、行と列の見出しつき）と節を原文のまま（文字だけにして、表はタブ区切り）並べ、Claude で英訳したもの。価格・期間・意見は原文の欄のまま。英訳の数字は原文と照合する。",
  headline: (_read, doc, names) => {
    const filer = nameEn(names, doc.filer_name, doc.edinet_code) ?? doc.filer_name ?? "?";
    const other = doc.subject_edinet_code ? names?.entries?.get(doc.subject_edinet_code) : null;
    const otherName = other?.name_en ?? other?.name ?? "?";
    const type = DOC_TYPE_EN[doc.doc_type_code ?? ""] ?? "Tender offer document";
    return OFFEROR_SIDE.includes(doc.doc_type_code ?? "") ? `${type}: ${filer} → ${otherName}` : `${type}: ${filer} (subject) on the offer by ${otherName}`;
  },
  figures: (read) =>
    read.numbers.map((n) => ({ item: n.label_en, item_ja: n.label_ja, value: n.display, raw: n.value, row: n.row_heading, column: n.column_heading })),
  items: (read) =>
    read.items.filter((i) => /BaseDate/.test(i.element_id)).map((i) => ({ item: i.label_en, item_ja: i.label_ja, value: i.value })),
});
export const GET = route.GET;
export const OPTIONS = route.OPTIONS;
