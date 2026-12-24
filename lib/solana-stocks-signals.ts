/**
 * /api/solana-stocks/signals?date=YYYY-MM-DD — of the filings by (or about) companies that have a Solana stock token,
 * those EDGAR made public on that New York date while the US regular session was closed (before 9:30, after the
 * close — 16:00, or 13:00 on an early close — or on a weekend / NYSE holiday), kept by fixed rules:
 *
 *   SCHEDULE 13D           every new one
 *   SCHEDULE 13D/A         a reporting person's % of class up 2.00 points or more from the filing it amends
 *   SC TO-T, SC TO-I, SC 14D9 and their /A   every one (a tender offer starts, changes, is answered or ends)
 *   8-K, 8-K/A             only with one of KEEP_8K_ITEMS
 *
 * Which filings: SEC full-text search's list of that day's filings by form (efts.sec.gov, the index behind EDGAR's
 * full-text search), matched by CIK to the token list. Each filing's time is its own header (.hdr.sgml). Published =
 * acceptance time, or 06:00 New York time on the filing date when that is later than the day it was accepted
 * (EDGAR dates a filing made after 17:30 the next business day and disseminates it then); `published_basis` says
 * which was used. No judgement: a filing is in or out by the rules above, and each says which rule kept it.
 */
import { cikFor, secTickerMap } from "./edgar";
import { changes, readSchedule13 } from "./sec-13dg";
import { EIGHT_K_ITEMS, getHeader, itemsOut } from "./sec-filings";
import { SEC_CACHE, filingIndexUrl, secJson } from "./sec-fetch";
import type { SolanaStocksFile } from "./solana-stocks";
import { NYSE_CALENDAR_SOURCE, etIso, etParts, inCalendar, marketState, nextOpen, publishedAt } from "./us-market";

export const KEEP_8K_ITEMS = ["1.01", "1.02", "1.03", "2.01", "2.02", "2.06", "3.01", "4.02", "5.01", "5.02"] as const;
export const MIN_13D_INCREASE_PTS = 2;
export const SIGNAL_FORM_QUERIES = ["8-K", "SC TO-T", "SC TO-I", "SC 14D9", "SCHEDULE 13D"] as const;
const TENDER = ["SC TO-T", "SC TO-T/A", "SC TO-I", "SC TO-I/A", "SC 14D9", "SC 14D9/A"];

export const PIPELINE = "osd-us-off-hours-signals-v1";

/** The paid route's description (CDP: 500 characters at most). */
export const SIGNALS_DESCRIPTION =
  "SEC filings made public while the US market was closed (before 9:30, after 16:00 ET, weekends, NYSE holidays) on companies with a Solana stock token (xStocks / Ondo / Backpack), for one New York date (date=YYYY-MM-DD): new 13Ds, 13D/As up 2+ points, tender offers, 8-Ks with key items. Each with its token mints, publication time and the next open. A date with none is free. 0.01 USDC on Solana/Base/Polygon or 1.5 JPYC.";


export function rulesOut() {
  return {
    window: "published on EDGAR while the US regular session (9:30–16:00 America/New_York; 13:00 on NYSE early closes) was closed, or on a weekend / NYSE holiday",
    calendar: NYSE_CALENDAR_SOURCE,
    schedule_13d: "SCHEDULE 13D: every new one. SCHEDULE 13D/A: kept when a reporting person's percent of class is up 2.00 points or more from the filing it amends (previousAccessionNumber).",
    tender_offers: "SC TO-T, SC TO-I, SC 14D9 and their amendments: every one.",
    form_8k: { kept_items: KEEP_8K_ITEMS.map((i) => ({ item: i, name: EIGHT_K_ITEMS[i] })), rule: "8-K / 8-K/A with at least one of these items" },
    published_at: "the acceptance time, or 06:00 New York time on the filing date when the filing date is later than the New York date it was accepted on",
  };
}

interface EftsHit {
  _source: { ciks?: string[]; form?: string; adsh?: string; file_date?: string; items?: string[]; display_names?: string[] };
}

/** One day's filings of one form (and its amendments) from SEC full-text search. Throws SecUnavailable. */
async function eftsDay(form: string, date: string, recent: boolean): Promise<EftsHit["_source"][]> {
  const out: EftsHit["_source"][] = [];
  for (let from = 0; from < 3000; from += 100) {
    const url = `https://efts.sec.gov/LATEST/search-index?q=&forms=${encodeURIComponent(form)}&dateRange=custom&startdt=${date}&enddt=${date}&from=${from}`;
    const j = await secJson<{ hits?: { total?: { value?: number }; hits?: EftsHit[] } }>(url, recent ? SEC_CACHE.search_recent : SEC_CACHE.search_past);
    const hits = j?.hits?.hits ?? [];
    out.push(...hits.map((h) => h._source));
    if (hits.length < 100 || from + 100 >= (j?.hits?.total?.value ?? 0)) break;
  }
  return out;
}

export interface Covered {
  /** CIK (10 digits) → the token tickers it files for. */
  byCik: Map<string, string[]>;
}

/** The token list's tickers → SEC CIKs (company_tickers.json, cached a day). */
export async function coveredCiks(file: SolanaStocksFile): Promise<Covered> {
  const map = await secTickerMap();
  const byCik = new Map<string, string[]>();
  for (const t of new Set(file.tokens.map((x) => x.ticker))) {
    const hit = map.get(t.replace(/\./g, "-"));
    if (!hit) continue;
    const k = String(hit.cik).padStart(10, "0");
    byCik.set(k, [...new Set([...(byCik.get(k) ?? []), t])]);
  }
  return { byCik };
}

export interface Candidate {
  accession: string;
  form: string;
  cik: string; // the covered company's CIK (its folder serves the filing)
  tickers: string[];
  items: string[];
  name: string | null;
}

/** One day's hits → the filings that concern a covered company and could pass a rule. Pure. */
export function candidates(hits: EftsHit["_source"][], covered: Covered): Candidate[] {
  const seen = new Map<string, Candidate>();
  for (const h of hits) {
    if (!h.adsh || !h.form || seen.has(h.adsh)) continue;
    const ciks = (h.ciks ?? []).map((c) => c.padStart(10, "0")).filter((c) => covered.byCik.has(c));
    if (!ciks.length) continue;
    const items = h.items ?? [];
    const is8k = h.form === "8-K" || h.form === "8-K/A";
    if (is8k && !items.some((i) => (KEEP_8K_ITEMS as readonly string[]).includes(i))) continue;
    if (!is8k && !TENDER.includes(h.form) && !h.form.startsWith("SCHEDULE 13D")) continue;
    const name = (h.display_names ?? []).find((d) => ciks.some((c) => d.includes(c))) ?? null;
    seen.set(h.adsh, { accession: h.adsh, form: h.form, cik: ciks[0], tickers: [...new Set(ciks.flatMap((c) => covered.byCik.get(c)!))], items, name });
  }
  return [...seen.values()];
}

export interface DayResult {
  date: string;
  complete: boolean;
  considered: number;
  in_session: number;
  rule_not_met: number;
  unreadable: number;
  signals: Record<string, unknown>[];
  left_out: Record<string, unknown>[];
}

export class DayNotAvailable extends Error {}

/**
 * One New York date's off-hours signals. `deadlineMs` bounds the work: past it, the result is marked incomplete
 * (the route answers 503, uncharged; every SEC response read so far is cached for the retry). Throws SecUnavailable.
 */
export async function offHoursDay(date: string, file: SolanaStocksFile, now: Date, deadlineMs = Date.now() + 45_000): Promise<DayResult> {
  if (!inCalendar(date)) throw new DayNotAvailable(`dates in 2026–2027 only (the NYSE calendar used)`);
  const today = etParts(now).date;
  if (date > today) throw new DayNotAvailable("a future date");
  const recent = date >= etParts(new Date(now.getTime() - 2 * 86_400_000)).date;
  const covered = await coveredCiks(file);
  const hits = (await Promise.all(SIGNAL_FORM_QUERIES.map((f) => eftsDay(f, date, recent)))).flat();
  const cands = candidates(hits, covered);
  const tokensOf = (tickers: string[]) =>
    file.tokens.filter((t) => tickers.includes(t.ticker)).map((t) => ({ ticker: t.ticker, symbol: t.symbol, solana_mint: t.solana_mint, issuer: t.issuer }));

  const res: DayResult = { date, complete: true, considered: cands.length, in_session: 0, rule_not_met: 0, unreadable: 0, signals: [], left_out: [] };
  for (const c of cands) {
    if (Date.now() > deadlineMs) {
      res.complete = false;
      break;
    }
    const h = await getHeader(c.cik, c.accession);
    if (!h?.accepted_at) {
      res.unreadable += 1;
      res.left_out.push({ accession: c.accession, form: c.form, reason: "header not readable" });
      continue;
    }
    const pub = publishedAt(new Date(h.accepted_at), h.filing_date);
    const m = marketState(pub.at);
    if (m.state === "open") {
      res.in_session += 1;
      continue;
    }
    const reasons: string[] = [];
    let detail: Record<string, unknown> = {};
    if (h.form === "8-K" || h.form === "8-K/A") {
      const kept = h.items.filter((i) => (KEEP_8K_ITEMS as readonly string[]).includes(i));
      if (!kept.length) {
        res.rule_not_met += 1;
        continue;
      }
      reasons.push(`8-K item ${kept.join(", ")}`);
      detail = { items: itemsOut(h.items) };
    } else if (TENDER.includes(h.form)) {
      reasons.push(`tender offer filing (${h.form})`);
      detail = { subject: h.subject ? { name: h.subject.name, cik: h.subject.cik } : null, filed_by: h.filed_by.map((p) => ({ name: p.name, cik: p.cik })) };
    } else if (h.form === "SCHEDULE 13D" || h.form === "SCHEDULE 13D/A") {
      const read = await readSchedule13(c.cik, c.accession);
      if (!read) {
        res.unreadable += 1;
        res.left_out.push({ accession: c.accession, form: h.form, reason: "no machine-readable primary_doc.xml" });
        continue;
      }
      const ch = changes(read.doc, read.previous);
      if (h.form === "SCHEDULE 13D") reasons.push("new Schedule 13D");
      else {
        const up = ch.filter((x) => x.change_pct_points != null && Number(x.change_pct_points) >= MIN_13D_INCREASE_PTS);
        if (!read.previous) {
          res.rule_not_met += 1;
          res.left_out.push({ accession: c.accession, form: h.form, reason: read.previous_note ?? "previous filing not readable: change unknown" });
          continue;
        }
        if (!up.length) {
          res.rule_not_met += 1;
          continue;
        }
        reasons.push(`Schedule 13D/A: ${up.map((x) => `${x.name} ${x.previous_percent_of_class}% → ${x.percent_of_class}%`).join("; ")}`);
      }
      detail = {
        reporting_persons: ch,
        event_date: read.doc.event_date,
        purpose_item4: read.doc.purpose,
        previous_accession: read.doc.previous_accession,
      };
    } else {
      res.rule_not_met += 1;
      continue;
    }
    const open = nextOpen(pub.at);
    res.signals.push({
      form: h.form,
      accession: c.accession,
      company: { name: c.name, cik: c.cik, tickers: c.tickers },
      solana_tokens: tokensOf(c.tickers),
      accepted_at: etIso(new Date(h.accepted_at)),
      filing_date: h.filing_date,
      published_at: etIso(pub.at),
      published_basis: pub.basis,
      market: { state: m.state, reason: m.reason },
      next_regular_open: open ? etIso(open) : null,
      reasons,
      ...detail,
      url: filingIndexUrl(c.cik, c.accession),
    });
  }
  res.signals.sort((a, b) => String(a.published_at).localeCompare(String(b.published_at)));
  return res;
}

/** The latest New York date to ask for by default: today. Pure. */
export const todayEt = (now: Date) => etParts(now).date;

export { cikFor };
