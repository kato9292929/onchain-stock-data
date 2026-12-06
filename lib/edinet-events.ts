/**
 * Recent events on one company (the free MCP's get_company_events): one English line per filing event over the last
 * 365 days, newest first — tender offers, large shareholding reports, share buybacks and extraordinary reports — each
 * ending with the paid per-call URL that returns the details. Read mechanically from the same summaries as
 * /api/edinet/company/{code}; no model is used, so a call costs nothing but EDINET reads (cached).
 */
import { summaryFor } from "./edinet-code-docs-route";
import { BUYBACKS_KIND, TENDER_OFFERS_KIND, EXTRAORDINARY_KIND } from "./edinet-kinds";
import { largeShareholders } from "./edinet-holders";
import { getCodeList } from "./edinet-codelist";
import { commas, name } from "./edinet-text";
import { contentsLine } from "./edinet-esr-contents";
import { EDINET_PRICE_UNITS, PUBLIC_BASE_URL } from "./x402";

export const EVENTS_WINDOW_DAYS = 365;
export const SOURCE_LINE =
  "Source: EDINET (Financial Services Agency, Japan), used under the Public Data License 1.0 (PDL1.0); edited by onchain-stock-data. Read mechanically from the filings; no model is used.";
export const MACHINE_NOTE = "Machine-translated fields are marked; the Japanese original prevails.";

type Named = { name_en?: string | null; name_ja?: string | null; name_romaji?: string } | null | undefined;
type Card = {
  ref: string;
  offeror_type?: string | null;
  offeror: Named;
  subject: Named & { code?: string | null };
  status: string | null;
  price: { per: string; jpy: string }[];
  period: { start: string | null; end: string | null } | null;
  filings: { first: string | null; last: string | null; latest_doc_id?: string | null };
};
type Buyback = {
  resolved_on: string | null;
  resolutions?: string[];
  by_tender_offer?: boolean;
  period: { start: string | null; end: string | null } | null;
  cap: { shares: string | null; jpy: string | null } | null;
  cumulative: { as_of: string | null; shares: string | null; jpy: string | null } | null;
  progress_pct: { shares: string | null; jpy: string | null } | null;
  latest_doc_id?: string | null;
};
type Esr = { filed: string; doc_id?: string; type: string; reasons: { reason: string; contents?: Record<string, unknown> }[] | null; machine_translated?: boolean };
type Holding = { filed: string | null; doc_id?: string; obligation_date?: string | null; kind: string; holder: Named; ratio_pct: number | null; ratio_previous_pct: number | null; change_pt: number | null; joint_holders: unknown[] };
export type EventParts = {
  company: { code: string; name_en: string | null; name_ja: string | null; name_romaji?: string };
  tender_offers: Card[];
  buybacks: Buyback[];
  extraordinary: Esr[];
  holdings: Holding[];
  holdings_older?: { filed: string | null; kind: string; holder: Named; doc_id?: string }[];
};

const pct = (v: number | string | null | undefined) => (v == null ? "–" : `${v}%`);

/** The events as lines, newest first. Pure. */
export function eventLines(p: EventParts, since: string): { date: string; line: string; translated: boolean; details?: false; doc?: string | null }[] {
  const out: { date: string; line: string; translated: boolean; details?: false; doc?: string | null }[] = [];
  for (const c of p.tender_offers) {
    const price = c.price?.[0] ? `JPY ${commas(c.price[0].jpy)} per ${c.price[0].per}` : "price not read";
    const date = c.filings?.last ?? c.period?.start ?? "";
    const self = /self tender/.test(c.offeror_type ?? "");
    const who = self ? `Self tender offer by ${name(c.offeror)} (buying back its own shares)` : `Tender offer by ${name(c.offeror)} for ${name(c.subject)}`;
    out.push({ date, doc: c.filings?.latest_doc_id, translated: false, line: `${who}: ${price}, period ${c.period?.start ?? "–"} to ${c.period?.end ?? "–"}; ${c.status ?? "status not read"}.` });
  }
  for (const h of p.holdings) {
    const kind = h.kind === "change" ? "Large shareholding change report" : h.kind === "correction" ? "Large shareholding report (amended)" : "Large shareholding report";
    const change = h.ratio_previous_pct != null ? `${pct(h.ratio_previous_pct)} → ${pct(h.ratio_pct)}${h.change_pt != null ? ` (${h.change_pt >= 0 ? "+" : ""}${h.change_pt} pt)` : ""}` : pct(h.ratio_pct);
    const n = h.joint_holders?.length ?? 0;
    out.push({ date: h.filed ?? "", doc: h.doc_id, translated: false, line: `${kind}${h.obligation_date ? ` (holding as of ${h.obligation_date})` : ""}: ${name(h.holder)} ${change}${n > 1 ? `, ${n} holders jointly` : ""}.` });
  }
  for (const h of p.holdings_older ?? []) {
    const kind = h.kind === "change" ? "Large shareholding change report" : h.kind === "correction" ? "Large shareholding report (amended)" : "Large shareholding report";
    out.push({ date: h.filed ?? "", translated: false, line: `${kind}: ${name(h.holder)} (not read here; the filing: ${h.doc_id ? `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${h.doc_id}.pdf` : "–"}).`, details: false });
  }
  for (const b of p.buybacks) {
    const cap = [b.cap?.shares ? `${commas(b.cap.shares)} shares` : null, b.cap?.jpy ? `JPY ${commas(b.cap.jpy)}` : null].filter(Boolean).join(" / ");
    const resolved = b.resolutions?.length ? b.resolutions.join(", ") : b.resolved_on ?? "–";
    const prog = b.cumulative?.as_of ? `; bought ${b.cumulative.shares ? commas(b.cumulative.shares) + " shares" : "–"}${b.progress_pct?.shares ? ` (${b.progress_pct.shares}% of the cap)` : ""} by ${b.cumulative.as_of}` : "";
    out.push({ date: b.cumulative?.as_of ?? b.resolved_on ?? "", doc: b.latest_doc_id, translated: false, line: `Share buyback${b.by_tender_offer ? " by tender offer" : ""} resolved ${resolved}: ${cap ? `up to ${cap}` : "cap not read"}, period ${b.period?.start ?? "–"} to ${b.period?.end ?? "–"}${prog}.` });
  }
  for (const e of p.extraordinary) {
    const why = e.reasons?.length ? e.reasons.map((r) => { const c = contentsLine(r.contents ?? null); return r.reason + (c ? ` — ${c}` : ""); }).join("; ") : "reason not read";
    out.push({ date: e.filed, doc: e.doc_id, translated: !!e.machine_translated, line: `${e.type}: ${why}${e.machine_translated ? " [machine-translated]" : ""}.` });
  }
  return out.filter((e) => e.date >= since).sort((a, b) => b.date.localeCompare(a.date));
}

const PDF = "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/";
export const detailsUrl = (code: string) => `${PUBLIC_BASE_URL}/api/edinet/company/${encodeURIComponent(code)}`;
export const detailsPrice = () => (Number(EDINET_PRICE_UNITS.company) / 1e6).toString();

/** The English text the MCP returns. Pure. */
export function eventsText(p: EventParts, now: Date): string {
  const since = new Date(now.getTime() - EVENTS_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  const lines = eventLines(p, since);
  const tail = `Details (${detailsPrice()} USDC): ${detailsUrl(p.company.code)}`;
  const head = `${name(p.company)} (${p.company.code}) — events in its EDINET filings, ${since} to ${now.toISOString().slice(0, 10)}, newest first: ${lines.length}.`;
  return [
    head,
    "",
    ...(lines.length ? lines.map((e) => `- ${e.date} ${e.line}${e.details === false ? "" : `${e.doc ? ` Filing: ${PDF}${e.doc}.pdf.` : ""} ${tail}`}`) : ["No tender offer, large shareholding report, share buyback or extraordinary report in this period."]),
    "",
    SOURCE_LINE,
    ...(lines.some((e) => e.translated) ? [MACHINE_NOTE] : []),
  ].join("\n");
}

/** Read the four kinds for one code; null when EDINET has nothing on it. Throws when EDINET cannot be read. */
export async function companyEvents(code: string, now = new Date()) {
  const [names, bb, tob, esr] = await Promise.all([
    getCodeList(),
    summaryFor({ ...BUYBACKS_KIND, windowDays: EVENTS_WINDOW_DAYS }, code),
    summaryFor(TENDER_OFFERS_KIND, code),
    summaryFor(EXTRAORDINARY_KIND, code),
  ]);
  const lh = await largeShareholders(code, names);
  const company = (bb?.body.company ?? tob?.body.company ?? esr?.body.company ?? null) as EventParts["company"] | null;
  const entry = [...(names?.entries?.values() ?? [])].find((e) => e.code === code);
  const co = company ?? (entry ? { code, name_en: entry.name_en, name_ja: entry.name } : null);
  if (!co) return null;
  const parts: EventParts = {
    company: co,
    tender_offers: (tob?.body.tender_offers as Card[]) ?? [],
    buybacks: (bb?.body.buybacks as Buyback[]) ?? [],
    extraordinary: (esr?.body.reports as Esr[]) ?? [],
    holdings: (lh?.filings as unknown as Holding[]) ?? [],
    holdings_older: (lh?.older as EventParts["holdings_older"]) ?? [],
  };
  return { text: eventsText(parts, now), parts };
}
