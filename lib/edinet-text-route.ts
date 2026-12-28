/**
 * GET /api/edinet/text/{code}            free: the latest 有価証券報告書 and, for each of its three items (issues, risks,
 *                                        mdna), its heading, length, whether its English is kept, and the paid URL.
 * GET /api/edinet/text/{code}?section=   paid: that item, paragraph by paragraph, Japanese original with English.
 *
 * Money and model calls (the owner's work order of 2026-12-28, EDINET402 annual-report text):
 * - A bad code or section, no annual report, an item the report does not carry: answered free, before any 402.
 * - No model call before payment. Over x402 the English is made only once the payment is verified (in the handler);
 *   under TRANSLATED_MIN of the characters done in time → 503 and nothing is settled; what was done is kept, so the
 *   next request goes on from it.
 * - Over Lightning (L402) an invoice is issued only for an item whose English is already kept (≥ TRANSLATED_MIN):
 *   L402's challenge runs the handler first, and that run never calls the model (`probe`).
 * - The monthly cap (MONTHLY_CAP_MICRO_USD): once reached, an item not yet kept is refused free, before any 402.
 *   Kept items go on selling.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { withPublicCors, challengeLimiter } from "./x402-route";
import { parseL402Authorization, l402Config } from "./l402";
import { SOURCE_LABEL, EDITED_LABEL, PDL_URL } from "./edinet";
import { annualTextFor, paragraphsOf, TEXT_SECTIONS, isTextSection, type AnnualText, type TextSection } from "./edinet-annual-text";
import {
  defaultDeps,
  keptParagraphs,
  translateParagraphs,
  MONTHLY_CAP_MICRO_USD,
  TRANSLATION_MODEL,
  TRANSLATION_NOTE,
  type ParagraphOut,
  type TranslateDeps,
} from "./edinet-translate";
import { EDINET_PRICE_JPYC, EDINET_PRICE_UNITS, usdcOf } from "./x402";
import { L402_PRICES_SATS } from "./l402-prices";
import { l402DeliveryStore } from "./l402-store";

/** An item is sold once this share of its characters has English. */
export const TRANSLATED_MIN = 0.9;
/** Translation inside the paid call stops here (from the handler's start): verify before, settle after, in 60 s. */
export const TRANSLATE_BUDGET_MS = 32_000;
const TSE_CODE = /^[0-9][0-9A-Z]{3}$/;
const PIPELINE = "edinet-text-v1";
const PROCESSED_BY =
  "onchain-stock-data — 最新の有価証券報告書（訂正があれば訂正後）の inline XBRL から、その項目のテキストブロックを書かれたとおりに段落ごとに読み、各段落に機械翻訳の英文を付けたもの。要約・評価・採点はしていない。数値は原文のまま（英文が原文の数値をすべて含まない段落は日本語のみ）。";

export const textPrice = () => ({ usdc: usdcOf(EDINET_PRICE_UNITS.text), jpyc: EDINET_PRICE_JPYC.text, sats: L402_PRICES_SATS.text });

const codeOf = (req: NextRequest) => decodeURIComponent(new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "").trim().toUpperCase();
const sectionOf = (req: NextRequest) => new URL(req.url).searchParams.get("section");
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => NextResponse.json(body, { status, headers });
const free = (req: NextRequest, body: unknown, status: number, headers: Record<string, string> = {}) =>
  withPublicCors(async () => json(body, status, headers))(req);

/** Read once per code for a while in this instance: the free step reads it, the paid call (within a minute) reuses it. */
const read = new Map<string, { at: number; value: Promise<AnnualText | null> }>();
export function annualTextCached(code: string, load: (code: string) => Promise<AnnualText | null> = annualTextFor) {
  const hit = read.get(code);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.value;
  const value = load(code);
  read.set(code, { at: Date.now(), value });
  value.catch(() => read.delete(code));
  if (read.size > 200) read.delete(read.keys().next().value!);
  return value;
}

const sourceOf = (t: AnnualText, section?: TextSection) => ({
  provider: "EDINET (Financial Services Agency, Japan)",
  attribution: SOURCE_LABEL,
  terms: PDL_URL,
  edited: EDITED_LABEL,
  processed_by: PROCESSED_BY,
  pipeline: PIPELINE,
  doc_id: section ? t.sections[section]?.doc_id ?? t.report.doc_id : t.report.doc_id,
  pdf_url: section ? `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${t.sections[section]?.doc_id ?? t.report.doc_id}.pdf` : t.report.pdf_url,
  ...(section ? { element_id: TEXT_SECTIONS[section].element, translation: TRANSLATION_NOTE, model: TRANSLATION_MODEL } : {}),
  labels: "Item headings: the EDINET taxonomy's standard Japanese and English labels (FSA, 2026 taxonomy).",
});

const reportOf = (t: AnnualText) => ({ type: t.report.type, type_ja: t.report.type_ja, submitted: t.report.submitted, period_end: t.report.period_end });

export interface TextDeps {
  load: (code: string) => Promise<AnnualText | null>;
  translate: () => TranslateDeps;
  now: () => number;
  /** Translation budget inside the paid call, ms (default TRANSLATE_BUDGET_MS). */
  budgetMs?: number;
  /** Test seam: the per-client limit on free reads. */
  allowFree?: (ip: string, nowS: number) => boolean;
  allowPaying?: (ip: string, nowS: number) => boolean;
  l402Offered?: () => boolean;
}
const defaults: TextDeps = { load: (c) => annualTextCached(c), translate: defaultDeps, now: () => Date.now() };

type Loaded = { kind: "ok"; t: AnnualText } | { kind: "answer"; res: NextResponse };
async function loadFor(code: string, deps: TextDeps, lightning = false): Promise<Loaded> {
  try {
    const t = await deps.load(code);
    if (!t) return { kind: "answer", res: json({ error: "no_annual_report", message: `No annual securities report (有価証券報告書) by ${code} on EDINET in the last 400 days. ${lightning ? notCharged(true) : "Nothing was charged."}`, code, source: SOURCE_LABEL }, 404) };
    return { kind: "ok", t };
  } catch (e) {
    return { kind: "answer", res: json({ error: "edinet_unavailable", message: `EDINET could not be read just now (${e instanceof Error ? e.message : String(e)}). ${notCharged(lightning)}`, code, source: SOURCE_LABEL }, 502, { "Retry-After": "60" }) };
  }
}

/** The free answer: the report and its items, no text. */
export async function textList(code: string, t: AnnualText, origin: string, deps: TextDeps) {
  const tr = deps.translate();
  let capReached = false;
  try {
    capReached = !!tr.store && (await tr.store.spent(new Date(deps.now()).toISOString().slice(0, 7))) >= MONTHLY_CAP_MICRO_USD;
  } catch {
    // Unknown: shown as buyable; the paid step checks again before any 402.
  }
  const price = textPrice();
  const sections = await Promise.all(
    (Object.keys(TEXT_SECTIONS) as TextSection[]).map(async (s) => {
      const def = TEXT_SECTIONS[s];
      const text = t.sections[s]?.text;
      if (!text) return { section: s, label_ja: def.label_ja, label_en: def.label_en, in_report: false };
      const paras = paragraphsOf(text);
      let ratio = 0;
      try {
        ratio = (await keptParagraphs(paras, tr)).ratio;
      } catch {
        ratio = 0;
      }
      const stored = ratio >= TRANSLATED_MIN;
      return {
        section: s,
        label_ja: def.label_ja,
        label_en: def.label_en,
        in_report: true,
        chars: text.length,
        paragraphs: paras.length,
        english_kept: stored,
        english_kept_ratio: Math.round(ratio * 1000) / 1000,
        buy: `${origin}/api/edinet/text/${code}?section=${s}`,
        price,
        ...(stored ? {} : capReached ? { not_accepted: "This month's translation budget is used up: this item can be bought again next month." } : { lightning: "Over Lightning (L402) once its English is kept; over x402 now (translated when you pay)." }),
      };
    }),
  );
  const name = t.company.name_en ?? t.company.name_ja ?? code;
  const lines = [
    `# ${name} (${code}) — annual securities report text on EDINET, by item`,
    `${t.report.type} for the period ended ${t.report.period_end ?? "(not stated)"}, filed ${t.report.submitted ?? "(not stated)"} (EDINET ${t.report.doc_id}). PDF: ${t.report.pdf_url}`,
    "",
    ...sections.map((s) =>
      "chars" in s
        ? `- ${s.section}: ${s.label_en} (${s.label_ja}) — ${s.chars} characters in Japanese${s.english_kept ? ", English kept" : ""}. ${s.price.usdc} USDC / ${s.price.jpyc} JPYC${s.english_kept && s.price.sats ? ` / ${s.price.sats} sats` : ""}: ${s.buy}`
        : `- ${s.section}: ${s.label_en} (${s.label_ja}) — not in this report.`,
    ),
    "",
    "Each item is the report's text as written, paragraph by paragraph, with a machine translation into English (numbers checked against the original; the Japanese prevails). No summary, no scoring.",
  ];
  return { text: lines.join("\n"), company: t.company, report: { doc_id: t.report.doc_id, ...reportOf(t), pdf_url: t.report.pdf_url }, sections, source: sourceOf(t) };
}

/** The English text of a paid item, readable in a chat. Pure. */
export function itemText(t: AnnualText, section: TextSection, paras: ParagraphOut[]): string {
  const def = TEXT_SECTIONS[section];
  const name = t.company.name_en ?? t.company.name_ja ?? t.company.code;
  const head = [
    `# ${name} (${t.company.code}) — ${def.label_en}`,
    `From its ${t.report.type.toLowerCase()} for the period ended ${t.report.period_end ?? "(not stated)"}, filed ${t.report.submitted ?? "(not stated)"} (EDINET ${t.sections[section]?.doc_id ?? t.report.doc_id}). Japanese heading: ${def.label_ja}.`,
    `Machine translation (${TRANSLATION_MODEL}); the Japanese original prevails. A paragraph marked [Japanese only] kept its original because the English did not carry every number.`,
  ];
  const body = paras.map((p) => (p.en != null ? p.en : `[Japanese only] ${p.ja}`));
  return [...head, "", ...body, "", "Source: EDINET (Financial Services Agency, Japan), PDL1.0. Edited by onchain-stock-data (osd.x402jp.com)."].join("\n\n").replace(/\n{3,}/g, "\n\n");
}

/** Work past the response: kept alive until it ends (outside a request, e.g. a test, it simply runs on). */
const keepAlive = (work: Promise<unknown>) => {
  try {
    after(() => work);
  } catch {
    // Not in a request scope.
  }
};

const hasX402Payment = (req: NextRequest) => req.headers.has("payment-signature") || req.headers.has("x-payment");
const paidOverLightning = (req: NextRequest) => parseL402Authorization(req.headers.get("authorization")).kind === "credential" && !hasX402Payment(req);
/** What a buyer is told when nothing is delivered: an x402 payment is not settled; a Lightning payment stays usable. */
const notCharged = (lightning: boolean) =>
  lightning ? "Your Lightning payment is kept: retry with the same L402 credential in a minute." : "Nothing was charged: retry in a minute with a new payment.";

/** Free reads (the list, the 402) download EDINET documents: limited per client. */
const freeReads = challengeLimiter(30, 60, 1_200);
const payingReads = challengeLimiter(120, 60, 5_000);
const l402Offered = () => !!l402Config() && L402_PRICES_SATS.text != null && !!l402DeliveryStore();
const clientIp = (req: NextRequest) => req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

/** The paid handler: runs after the payment is verified (x402) or the L402 credential checked — or as L402's probe. */
export function textHandler(deps: TextDeps = defaults) {
  return async (req: NextRequest): Promise<NextResponse> => {
    const started = deps.now();
    const code = codeOf(req);
    const section = sectionOf(req);
    const lightningPaid = paidOverLightning(req);
    const charged = lightningPaid ? notCharged(true) : "Nothing was charged.";
    if (!TSE_CODE.test(code) || !isTextSection(section)) return json({ error: "bad_request", message: charged }, 400);
    const loaded = await loadFor(code, deps, lightningPaid);
    if (loaded.kind === "answer") return loaded.res;
    const t = loaded.t;
    const text = t.sections[section]?.text;
    if (!text) return json({ error: "section_not_in_report", message: charged, code, section }, 404);
    const paras = paragraphsOf(text);
    const tr = deps.translate();
    // L402's challenge runs this handler before an invoice exists: never a model call then. A request carrying an
    // x402 payment is not a probe, whatever its Authorization says.
    // (textGet refuses a request carrying both an x402 payment and an L402 Authorization, so this cannot be faked.)
    const probe = parseL402Authorization(req.headers.get("authorization")).kind === "challenge";
    const lightning = paidOverLightning(req);
    let r;
    try {
      r = probe
        ? { ...(await keptParagraphs(paras, tr)), status: "done" as const, calls: 0, micro_usd: 0 }
        : await translateParagraphs(paras, tr, { deadline: started + (deps.budgetMs ?? TRANSLATE_BUDGET_MS), background: keepAlive, lock: `${t.sections[section]?.doc_id ?? t.report.doc_id}:${section}` });
    } catch {
      return json({ error: "translation_unavailable", message: `The kept English could not be read just now. ${notCharged(lightning)}`, code, section }, 503, { "Retry-After": "30" });
    }
    if (r.ratio < TRANSLATED_MIN) {
      // 5xx: settlement is cancelled, nothing is charged. What was translated is kept for the next request.
      console.warn(`[text] ${code} ${section}: ${Math.round(r.ratio * 100)}% translated (${r.status}${"reason" in r && r.reason ? `: ${r.reason}` : ""}), not delivered`);
      const why =
        r.status === "busy" ? "It is being translated for another request right now." : r.status === "monthly_cap" ? "This month's translation budget is used up." : `It is ${Math.round(r.ratio * 100)}% done so far.`;
      return json(
        {
          error: "translation_incomplete",
          message: `The English of this item is not ready. ${why} ${notCharged(lightning)} What is done is kept.`,
          code,
          section,
          translated_ratio: Math.round(r.ratio * 1000) / 1000,
        },
        503,
        { "Retry-After": "60" },
      );
    }
    const def = TEXT_SECTIONS[section];
    const body = {
      text: itemText(t, section, r.paragraphs),
      company: t.company,
      report: reportOf(t),
      section: { section, label_ja: def.label_ja, label_en: def.label_en, element_id: def.element },
      paragraphs: r.paragraphs.map((p) => ({ ja: p.ja, en: p.en, status: p.status === "untranslated" ? "untranslated" : p.status, ...(p.missing ? { numbers_not_carried_over: p.missing } : {}) })),
      chars: text.length,
      translated_ratio: Math.round(r.ratio * 1000) / 1000,
      source: sourceOf(t, section),
    };
    if (!probe) console.log(`[text] ${code} ${section}: ratio=${r.ratio.toFixed(3)} calls=${r.calls} micro_usd=${Math.round(r.micro_usd)} ms=${deps.now() - started}`);
    return json(body);
  };
}

/**
 * The GET: free answers first (bad request, no report, no such item, the list, the cap, no Lightning yet), then the
 * paywall for the item.
 */
export function textGet(paid: (req: NextRequest) => Promise<NextResponse>, deps: TextDeps = defaults) {
  return async (req: NextRequest): Promise<NextResponse> => {
    const code = codeOf(req);
    if (!TSE_CODE.test(code)) return free(req, { error: "bad_code", message: "code must be a 4-character TSE code such as 7203 or 593A", code }, 400);
    const section = sectionOf(req);
    if (section !== null && !isTextSection(section)) {
      return free(req, { error: "bad_section", message: `section must be one of: ${Object.keys(TEXT_SECTIONS).join(", ")} (or none, for the free list)`, code, section }, 400);
    }
    // One payment method per request: an L402 Authorization beside an x402 payment would be read as L402.
    if (hasX402Payment(req) && parseL402Authorization(req.headers.get("authorization")).kind !== "none") {
      return free(req, { error: "two_payment_methods", message: "Send either an x402 payment or an L402 Authorization, not both. Nothing was charged.", code }, 400);
    }
    // Every request is limited per client (the list always; a request with a payment header on a larger budget:
    // its header is not checked yet, so it must not open an unlimited way in).
    const paying = section !== null && (hasX402Payment(req) || paidOverLightning(req) || req.headers.has("x-payment-refetch"));
    const nowS = Math.floor(deps.now() / 1000);
    if (!(paying ? deps.allowPaying ?? payingReads : deps.allowFree ?? freeReads)(clientIp(req), nowS)) {
      return free(req, { error: "rate_limited", message: "Too many requests from this client: retry in a minute.", code }, 429, { "Retry-After": "60" });
    }
    // A paid Lightning credential goes straight to delivery (it was invoiced when the item's English was kept) —
    // only while L402 is offered here; otherwise the request takes the free gates like any other.
    if (paidOverLightning(req) && section !== null && (deps.l402Offered ?? l402Offered)()) return paid(req);
    // A refetch of a paid body: the paywall checks the payer's signature and the record before anything else.
    if (section !== null && req.headers.has("x-payment-refetch")) return paid(req);
    const loaded = await loadFor(code, deps);
    if (loaded.kind === "answer") return withPublicCors(async () => loaded.res)(req);
    const t = loaded.t;
    if (section === null) return free(req, await textList(code, t, new URL(req.url).origin, deps), 200);
    const text = t.sections[section]?.text;
    if (!text) {
      return free(req, { error: "section_not_in_report", message: `This report does not tag ${TEXT_SECTIONS[section].label_en} (${TEXT_SECTIONS[section].element}). Nothing was charged.`, code, section, doc_id: t.report.doc_id }, 404);
    }
    const tr = deps.translate();
    let ratio = 0;
    try {
      ratio = (await keptParagraphs(paragraphsOf(text), tr)).ratio;
    } catch {
      ratio = 0;
    }
    if (ratio < TRANSLATED_MIN) {
      // Not kept yet: it can only be made after an x402 payment, and only if the model may be called this month.
      if (!tr.batch || !tr.store) {
        return free(req, { error: "translation_unavailable", message: "English for this item cannot be made right now. Nothing was charged.", code, section }, 503, { "Retry-After": "3600" });
      }
      let spent: number;
      try {
        spent = await tr.store.spent(new Date(deps.now()).toISOString().slice(0, 7));
      } catch {
        return free(req, { error: "translation_unavailable", message: "English for this item cannot be made right now. Nothing was charged; retry shortly.", code, section }, 503, { "Retry-After": "60" });
      }
      if (spent >= MONTHLY_CAP_MICRO_USD) {
        return free(req, { error: "not_accepted_this_month", message: "This month's translation budget is used up, so items whose English is not yet kept are not sold until next month. Nothing was charged. Items marked english_kept in the free list are still sold.", code, section, list: `/api/edinet/text/${code}` }, 503);
      }
      const l402 = parseL402Authorization(req.headers.get("authorization"));
      if (l402.kind === "challenge") {
        return free(req, { error: "lightning_not_yet", message: "Over Lightning (L402) this item is sold once its English is kept. Buy it now over x402 (USDC on Solana, Base or Polygon, or JPYC): it is translated when you pay. Nothing was charged.", code, section }, 409);
      }
    }
    return paid(req);
  };
}
