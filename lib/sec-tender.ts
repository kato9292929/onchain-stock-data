/**
 * US tender offers as cards, one per offer, in the same shape as EDINET402's (lib/edinet-tob.ts): offeror, subject,
 * price (with its history), period (with the extension history), the subject's position (Schedule 14D-9) and the
 * result. Read from the filings themselves, never generated: each value comes with the sentence it was read from
 * (`as_written`), the filing's accession number, acceptance time and URL. A value whose sentence is not found is
 * null — nothing is estimated.
 *
 * Forms, as EDGAR names them in the submissions lists (checked 2026-12-11 against filed offers): SC TO-T (third-party
 * offer), SC TO-I (issuer offer), each with /A amendments, and SC 14D9 (+ /A), the subject's position. SC TO-C and
 * SC14D9C (communications before an offer starts) are not offers and are not read.
 *
 * Grouping: an SC TO-T / SC TO-I starts an offer; its amendments and the subject's 14D-9s join it by the subject's
 * SEC file number (005-…), the latest offer at or before them. Where this company is the offeror, the subject's own
 * filing list is read for its 14D-9s.
 */
import { getFilingDocuments, getHeader, getSubmissions, htmlToText, sentenceAt, type FilingDocument, type FilingHeader, type SubmissionRow } from "./sec-filings";
import { archiveDir, filingIndexUrl, secText } from "./sec-fetch";

export const TO_FORMS = ["SC TO-T", "SC TO-T/A", "SC TO-I", "SC TO-I/A"] as const;
export const D9_FORMS = ["SC 14D9", "SC 14D9/A"] as const;
export const TENDER_FORMS: readonly string[] = [...TO_FORMS, ...D9_FORMS];

const isOriginal = (f: string) => f === "SC TO-T" || f === "SC TO-I";
const familyOf = (f: string) => (f.startsWith("SC TO-I") ? "I" : f.startsWith("SC TO-T") ? "T" : "D9");

export interface OfferGroup {
  key: string;
  family: "T" | "I";
  file_number: string;
  rows: SubmissionRow[]; // oldest first
}

/** A company's tender filings → offers, newest first. Pure. */
export function groupOffers(rows: SubmissionRow[]): OfferGroup[] {
  const tender = rows.filter((r) => TENDER_FORMS.includes(r.form)).sort((a, b) => a.accepted_at.localeCompare(b.accepted_at));
  const offers: OfferGroup[] = [];
  const latest = (pred: (o: OfferGroup) => boolean) => [...offers].reverse().find(pred);
  for (const r of tender) {
    const fam = familyOf(r.form);
    if (isOriginal(r.form)) {
      offers.push({ key: r.accession, family: fam as "T" | "I", file_number: r.file_number, rows: [r] });
      continue;
    }
    const byFile = (o: OfferGroup) => !!r.file_number && o.file_number === r.file_number;
    const target =
      fam === "D9"
        ? latest(byFile)
        : latest((o) => o.family === fam && (byFile(o) || (!r.file_number && !o.file_number)));
    if (target) target.rows.push(r);
    else if (fam === "D9") offers.push({ key: r.accession, family: "T", file_number: r.file_number, rows: [r] }); // the offeror's filings are elsewhere
  }
  return offers.reverse();
}

// ── reading sentences ───────────────────────────────────────────────────────

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** "November 30, 2026" → 2026-11-30. Pure. */
export function usDate(s: string): string | null {
  const m = /([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/.exec(s);
  if (!m) return null;
  const mi = MONTHS.indexOf(m[1].toLowerCase());
  return mi < 0 ? null : `${m[3]}-${String(mi + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

const DATE_RE = "([A-Za-z]+ \\d{1,2}, \\d{4})";
/** Up to n characters within one sentence: a full stop is allowed only in a.m. / p.m., No., U.S. or a number. */
const IN = (n: number) => `(?:[ap]\\.m\\.|No\\.|U\\.S\\.|\\d\\.\\d|[^.]){0,${n}}?`;
const AMOUNT = "\\$\\s?(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)";

export interface Read<T> {
  value: T;
  as_written: string;
}

/** The offer price per share: the first "for / at $X per Share" that is not a par value. Pure. */
export function readPrice(text: string): Read<{ usd: string; per: string }> | null {
  const re = new RegExp(`\\b(?:for|at|of)\\s+${AMOUNT}\\s+(?:in cash\\s+)?(?:net\\s+)?per\\s+((?:[A-Z][A-Za-z\\-]*\\s){0,4}(?:Share|share|ADS|American Depositary Share|Unit|unit)s?)\\b`, "g");
  for (const m of text.matchAll(re)) {
    if (/par value\s*(?:of\s*)?$/i.test(text.slice(Math.max(0, m.index! - 30), m.index! + 4))) continue;
    return { value: { usd: m[1].replace(/,/g, ""), per: m[2].trim() }, as_written: sentenceAt(text, m.index!) };
  }
  return null;
}

/** When the offer is scheduled to expire (Offer to Purchase): "will expire at … on <date>". Pure. */
export function readExpiration(text: string): Read<{ date: string; time: string | null }> | null {
  const re = new RegExp(`(?:will|shall)\\s+expire\\s+(?:at\\s+)?(${IN(120)})\\s*,?\\s+on\\s+${DATE_RE}`, "gi");
  for (const m of text.matchAll(re)) {
    const s = sentenceAt(text, m.index!);
    if (/waiting period|\bHSR\b/i.test(s)) continue;
    const d = usDate(m[2]);
    if (d) return { value: { date: d, time: m[1].replace(/\s+/g, " ").trim() || null }, as_written: sentenceAt(text, m.index!) };
  }
  return null;
}

/**
 * An amendment's extensions: "extended … until/to … on <date>" (not "was not extended", not a waiting period). One
 * sentence may state several ("first extended until … October 7, … and further extended until … October 15"): all
 * are returned, in the order written. Pure.
 */
export function readExtensions(text: string): Read<{ date: string }>[] {
  const re = new RegExp(`extend(?:ed|s|ing)?\\b${IN(250)}\\b(?:until|to)\\b${IN(160)}\\bon\\s+${DATE_RE}`, "gi");
  const out: Read<{ date: string }>[] = [];
  for (const m of text.matchAll(re)) {
    const s = sentenceAt(text, m.index!);
    if (/not\s+(?:be\s+)?extended/i.test(s)) continue;
    // Only the offer's own expiration, not a regulatory waiting period's.
    if (!/\bOffer\b|Expiration (?:Date|Time)/i.test(s) || /waiting period|\bHSR\b|Second Request/i.test(s)) continue;
    const d = usDate(m[1]);
    if (d && !out.some((x) => x.value.date === d)) out.push({ value: { date: d }, as_written: s });
    // A sentence naming more than one extension: the rest of it.
    const rest = s.slice(s.indexOf(m[1]) + m[1].length);
    for (const n of rest.matchAll(new RegExp(`extended${IN(160)}\\bon\\s+${DATE_RE}`, "gi"))) {
      const d2 = usDate(n[1]);
      if (d2 && !out.some((x) => x.value.date === d2)) out.push({ value: { date: d2 }, as_written: s });
    }
    if (out.length) break;
  }
  return out;
}

/** A price change: "increase … the Offer Price … from $X … to $Y". Pure. */
export function readPriceChange(text: string): Read<{ from_usd: string; to_usd: string }> | null {
  const m = new RegExp(`(?:increas|amend|rais)\\w*\\b${IN(200)}(?:Offer Price|offer price|purchase price|price)${IN(120)}from\\s+${AMOUNT}${IN(80)}\\bto\\s+${AMOUNT}`).exec(text);
  if (!m) return null;
  return { value: { from_usd: m[1].replace(/,/g, ""), to_usd: m[2].replace(/,/g, "") }, as_written: sentenceAt(text, m.index) };
}

export interface ResultRead {
  outcome: "accepted_for_payment" | "terminated" | "expired" | null;
  expired_on: string | null;
  shares_tendered: string | null;
  pct_tendered: string | null;
}

/** The final amendment's result: expiry, the shares validly tendered and their share, acceptance or termination. Pure. */
export function readResult(text: string): Read<ResultRead> | null {
  const t = /([\d,]{4,})\s+(?:[A-Za-z\-]+\s){0,4}?(?:Shares|shares|ADSs|Units|units)\b[^.]{0,160}?(?:were|had been|have been)\s+validly\s+tendered/.exec(text);
  const term = /(?:Offer|offer)\s+(?:was|has been|had been)\s+terminated|terminated the Offer/.exec(text);
  if (!t && !term) return null;
  const at = t ? t.index : term!.index;
  const s = sentenceAt(text, at, 900);
  const exp = new RegExp(`expired${IN(200)}\\bon\\s+${DATE_RE}`, "i").exec(text);
  const pct = t ? /approximately\s+(\d+(?:\.\d+)?)\s*%/.exec(text.slice(t.index, t.index + 600)) : null;
  const accepted = /\b(?:accepted|acceptance)\s+for\s+payment\b|\bhas\s+(?:irrevocably\s+)?accepted\s+(?:for\s+payment\s+)?all\b/i.test(text);
  return {
    value: {
      outcome: term ? "terminated" : accepted ? "accepted_for_payment" : exp ? "expired" : null,
      expired_on: exp ? usDate(exp[1]) : null,
      shares_tendered: t ? t[1].replace(/,/g, "") : null,
      pct_tendered: pct ? pct[1] : null,
    },
    as_written: s,
  };
}

export type Stance = "recommends_tendering" | "recommends_rejecting" | "neutral" | "no_position";

/** The subject board's position (Schedule 14D-9, Item 4). Pure. */
export function readStance(text: string): Read<Stance> | null {
  const tests: [RegExp, Stance][] = [
    [/recommends?\s+that[^.]{0,250}?\b(?:reject the Offer|not (?:to )?tender)/i, "recommends_rejecting"],
    [/recommends?\s+that[^.]{0,250}?\baccept the Offer/i, "recommends_tendering"],
    [/recommends?\s+that[^.]{0,250}?\btender (?:their|all of their|its)\b/i, "recommends_tendering"],
    [/remains? neutral|expresses no opinion/i, "neutral"],
    [/(?:is )?unable to take a position/i, "no_position"],
  ];
  for (const [re, stance] of tests) {
    const m = re.exec(text);
    if (m) return { value: stance, as_written: sentenceAt(text, m.index) };
  }
  return null;
}

// ── a card ──────────────────────────────────────────────────────────────────

export interface FilingRef {
  form: string;
  accession: string;
  accepted_at: string;
  filing_date: string;
  url: string;
}

const ref = (cik: string, r: SubmissionRow, doc?: string): FilingRef => ({
  form: r.form,
  accession: r.accession,
  accepted_at: r.accepted_at,
  filing_date: r.filing_date,
  url: doc ? `${archiveDir(cik, r.accession)}/${doc}` : filingIndexUrl(cik, r.accession),
});

/** The filing's main document (its own form type) and, for an original, the Offer to Purchase. Pure. */
export function mainDocs(form: string, docs: FilingDocument[]) {
  const main = docs.find((d) => d.type === form) ?? docs.find((d) => d.seq === "1") ?? null;
  const otp =
    docs.find((d) => /offer to purchase/i.test(d.description)) ??
    // EX-99.(A)(1)(A), EX-99.(a)(1)(i), EX-99.A1I …: the first exhibit (a)(1) is the Offer to Purchase.
    docs.find((d) => /^EX99A1(?:A|I)$/.test(d.type.toUpperCase().replace(/[^A-Z0-9]/g, ""))) ??
    null;
  return { main, otp };
}

async function textOf(url: string | undefined | null): Promise<string> {
  if (!url) return "";
  const html = await secText(url);
  return html ? htmlToText(html) : "";
}

export interface TenderCard {
  ref: string;
  kind: "third_party" | "issuer";
  role_of_this_company: "subject" | "offeror" | "subject_and_offeror";
  offeror: { name: string | null; cik: string | null; group_members: string[] };
  subject: { name: string | null; cik: string | null; file_number: string | null };
  status: "open" | "accepted_for_payment" | "terminated" | "expired_no_result_filed" | "expired" | "unknown";
  price: (Read<{ usd: string; per: string }> & FilingRef) | null;
  price_history: (Read<{ from_usd: string; to_usd: string }> & FilingRef)[];
  expiration: { date: string; time: string | null } | null;
  period_history: ({ event: "initial" | "extended"; date: string; as_written: string } & FilingRef)[];
  subject_position: (Read<Stance> & FilingRef) | null;
  result: (Read<ResultRead> & FilingRef) | null;
  filings: FilingRef[];
}

/**
 * One offer → its card. `cik` is the company whose filing list it came from (its folder serves every document).
 * Throws SecUnavailable.
 */
export async function buildCard(cik: string, o: OfferGroup, i: number, today: string): Promise<TenderCard> {
  const orig = o.rows.find((r) => isOriginal(r.form)) ?? null;
  let header: FilingHeader | null = orig ? await getHeader(cik, orig.accession) : await getHeader(cik, o.rows[0].accession);
  const subjectCik = header?.subject?.cik ?? null;
  const offeror = header?.filed_by[0] ?? null;

  // The subject's 14D-9s, when this company is the offeror (they are in the subject's list, not ours).
  let rows = o.rows;
  const fileNumber = header?.subject?.file_number ?? (o.file_number || null);
  if (subjectCik && Number(subjectCik) !== Number(cik) && !rows.some((r) => familyOf(r.form) === "D9") && fileNumber) {
    const subs = await getSubmissions(subjectCik);
    const first = orig?.accepted_at ?? "";
    const d9 = (subs?.rows ?? []).filter((r) => (D9_FORMS as readonly string[]).includes(r.form) && r.file_number === fileNumber && r.accepted_at >= first.slice(0, 10));
    rows = [...rows, ...d9].sort((a, b) => a.accepted_at.localeCompare(b.accepted_at));
  }

  const read = await Promise.all(
    rows.map(async (r) => {
      const folder = (D9_FORMS as readonly string[]).includes(r.form) && subjectCik && !o.rows.includes(r) ? subjectCik : cik;
      const docs = await getFilingDocuments(folder, r.accession);
      const { main, otp } = mainDocs(r.form, docs);
      return { r, folder, main, otp, text: await textOf(main?.url), otpText: isOriginal(r.form) ? await textOf(otp?.url) : "" };
    }),
  );

  const toReads = read.filter((x) => familyOf(x.r.form) !== "D9");
  const d9Reads = read.filter((x) => familyOf(x.r.form) === "D9");
  const fr = (x: (typeof read)[number]) => ref(x.folder, x.r, x.main?.document);

  // Price: the original's statement (the Offer to Purchase if the schedule does not say), then any change.
  const o0 = toReads.find((x) => isOriginal(x.r.form));
  const p0 = o0 ? readPrice(o0.text) ?? readPrice(o0.otpText) : null;
  const priceHistory = toReads.filter((x) => !isOriginal(x.r.form)).map((x) => ({ x, c: readPriceChange(x.text) })).filter((y) => y.c).map((y) => ({ ...y.c!, ...fr(y.x) }));
  const lastChange = priceHistory[priceHistory.length - 1];
  const price: TenderCard["price"] = lastChange
    ? { value: { usd: lastChange.value.to_usd, per: p0?.value.per ?? "Share" }, as_written: lastChange.as_written, form: lastChange.form, accession: lastChange.accession, accepted_at: lastChange.accepted_at, filing_date: lastChange.filing_date, url: lastChange.url }
    : p0 && o0
      ? { ...fr(o0), value: p0.value, as_written: p0.as_written }
      : null;

  // Period: the initial expiration, then each extension.
  const e0 = o0 ? readExpiration(o0.otpText) ?? readExpiration(o0.text) : null;
  const periodHistory: TenderCard["period_history"] = [];
  if (e0 && o0) periodHistory.push({ event: "initial", date: e0.value.date, as_written: e0.as_written, ...fr(o0) });
  for (const x of toReads.filter((y) => !isOriginal(y.r.form))) {
    for (const e of readExtensions(x.text)) {
      if (!periodHistory.some((p) => p.date === e.value.date)) periodHistory.push({ event: "extended", date: e.value.date, as_written: e.as_written, ...fr(x) });
    }
  }
  const lastPeriod = periodHistory[periodHistory.length - 1];
  const expiration = lastPeriod ? { date: lastPeriod.date, time: lastPeriod.event === "initial" ? (e0?.value.time ?? null) : null } : null;

  // Result: the newest amendment that states one.
  const res = [...toReads].reverse().map((x) => ({ x, r: readResult(x.text) })).find((y) => y.r);
  const result = res ? { ...res.r!, ...fr(res.x) } : null;

  // The subject's position: the newest 14D-9 that states one.
  const pos = [...d9Reads].reverse().map((x) => ({ x, s: readStance(x.text) })).find((y) => y.s);
  const subjectPosition = pos ? { ...pos.s!, ...fr(pos.x) } : null;

  const status: TenderCard["status"] = result?.value.outcome === "accepted_for_payment"
    ? "accepted_for_payment"
    : result?.value.outcome === "terminated"
      ? "terminated"
      : result?.value.outcome === "expired"
        ? "expired"
        : expiration
          ? expiration.date >= today
            ? "open"
            : "expired_no_result_filed"
          : "unknown";

  const thisIsSubject = subjectCik ? Number(subjectCik) === Number(cik) : true;
  const thisIsOfferor = offeror ? Number(offeror.cik) === Number(cik) : false;
  if (!header) header = null;
  return {
    ref: `T${i + 1}`,
    kind: o.family === "I" ? "issuer" : "third_party",
    role_of_this_company: thisIsSubject && thisIsOfferor ? "subject_and_offeror" : thisIsSubject ? "subject" : "offeror",
    offeror: { name: offeror?.name ?? null, cik: offeror?.cik ?? null, group_members: header?.group_members ?? [] },
    subject: { name: header?.subject?.name ?? null, cik: subjectCik, file_number: fileNumber },
    status,
    price,
    price_history: priceHistory,
    expiration,
    period_history: periodHistory,
    subject_position: subjectPosition,
    result,
    filings: read.map(fr),
  };
}

/** A company's tender offers (as subject or offeror): the newest `limit` read in full, the rest counted. */
export async function tenderOffers(cik: string, rows: SubmissionRow[], today: string, limit = 3) {
  const groups = groupOffers(rows);
  const cards: TenderCard[] = [];
  for (const [i, g] of groups.slice(0, limit).entries()) cards.push(await buildCard(cik, g, i, today));
  return { tender_offers: cards, older_offers: Math.max(0, groups.length - limit) };
}
