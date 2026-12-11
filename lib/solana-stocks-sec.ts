/**
 * The paid view of /api/solana-stocks/{ticker|symbol|mint}?view=full: the underlying US company's own disclosures,
 * read from each filing (as EDINET402 does for Japanese companies). No model; every value carries the filing's
 * accession number, acceptance time and URL.
 *
 *   tender_offers    SC TO-T / SC TO-I (+/A) and SC 14D9 (+/A), one card per offer (lib/sec-tender.ts)
 *   large_holdings   Schedule 13D / 13G (+/A) in XML (since 2024-12-18): holders, % of class, shares, the change
 *                    from the previous filing, 13D Item 4 in full (lib/sec-13dg.ts)
 *   current_reports  8-K / 8-K/A: item numbers and names, acceptance and publication time, the filing's URL
 *   financials       XBRL (lib/edgar.ts), unchanged
 */
import { SEC_SOURCE, financialsFor } from "./edgar";
import { changes, readSchedule13, XML_SINCE } from "./sec-13dg";
import { getSubmissions, itemsOut, type SubmissionRow, type Submissions } from "./sec-filings";
import { archiveDir, filingIndexUrl } from "./sec-fetch";
import { TENDER_FORMS, tenderOffers } from "./sec-tender";
import { etIso, marketState, publishedAt } from "./us-market";

export const LARGE_HOLDING_FORMS = ["SCHEDULE 13D", "SCHEDULE 13D/A", "SCHEDULE 13G", "SCHEDULE 13G/A"];
export const CURRENT_REPORT_FORMS = ["8-K", "8-K/A"];

/** Read in full per call (the rest are listed with their links). */
export const LIMITS = { tender_offers: 3, large_holdings_read: 10, large_holdings_listed: 30, current_reports: 20 } as const;

export const PIPELINE = "osd-us-disclosures-v1";

/** Whether a company has anything this view reads: a tender, 13D/13G or 8-K filing in its list. Pure. */
export function hasDisclosures(rows: SubmissionRow[]): boolean {
  return rows.some((r) => TENDER_FORMS.includes(r.form) || LARGE_HOLDING_FORMS.includes(r.form) || CURRENT_REPORT_FORMS.includes(r.form));
}

/** Acceptance → publication on EDGAR and whether the regular session was open then. Pure. */
export function timing(r: Pick<SubmissionRow, "accepted_at" | "filing_date">) {
  if (!r.accepted_at) return { accepted_at: null, published_at: null, published_basis: null, market: null };
  const acc = new Date(r.accepted_at);
  const pub = publishedAt(acc, r.filing_date);
  const m = marketState(pub.at);
  return { accepted_at: etIso(acc), published_at: etIso(pub.at), published_basis: pub.basis, market: { state: m.state, reason: m.reason } };
}

const docUrl = (cik: string, r: SubmissionRow) => (r.primary_document ? `${archiveDir(cik, r.accession)}/${r.primary_document}` : filingIndexUrl(cik, r.accession));

export function currentReports(cik: string, rows: SubmissionRow[], n: number = LIMITS.current_reports) {
  return rows
    .filter((r) => CURRENT_REPORT_FORMS.includes(r.form))
    .slice(0, n)
    .map((r) => ({
      form: r.form,
      accession: r.accession,
      filing_date: r.filing_date,
      ...timing(r),
      items: itemsOut(r.items),
      url: docUrl(cik, r),
      index_url: filingIndexUrl(cik, r.accession),
    }));
}

export async function largeHoldings(cik: string, rows: SubmissionRow[]) {
  const all = rows.filter((r) => LARGE_HOLDING_FORMS.includes(r.form) && r.filing_date >= XML_SINCE);
  const listed = all.slice(0, LIMITS.large_holdings_listed);
  const out = [];
  for (const [i, r] of listed.entries()) {
    const base = { form: r.form, accession: r.accession, filing_date: r.filing_date, ...timing(r), url: docUrl(cik, r), xml_url: `${archiveDir(cik, r.accession)}/primary_doc.xml` };
    if (i >= LIMITS.large_holdings_read) {
      out.push({ ...base, read: false });
      continue;
    }
    const read = await readSchedule13(cik, r.accession);
    if (!read) {
      out.push({ ...base, read: false, note: "no machine-readable primary_doc.xml in this filing" });
      continue;
    }
    const { doc, previous, previous_note } = read;
    out.push({
      ...base,
      read: true,
      schedule: doc.schedule,
      amendment_no: doc.amendment_no,
      event_date: doc.event_date,
      class_title: doc.class_title,
      issuer: doc.issuer,
      reporting_persons: doc.reporting_persons,
      change_from_previous: previous ? changes(doc, previous) : null,
      previous_accession: doc.previous_accession,
      ...(previous_note ? { previous_note } : {}),
      ...(doc.schedule === "13D" ? { purpose_item4: doc.purpose } : { rule: doc.rule }),
    });
  }
  return { since: XML_SINCE, total_since: all.length, filings: out };
}

export interface UsDisclosures {
  company: { name: string; cik: string; tickers: string[] };
  tender_offers: Awaited<ReturnType<typeof tenderOffers>>["tender_offers"];
  older_tender_offers: number;
  large_holdings: Awaited<ReturnType<typeof largeHoldings>>;
  current_reports: ReturnType<typeof currentReports>;
  financials: Awaited<ReturnType<typeof financialsFor>>;
  source: Record<string, unknown>;
}

/** Everything the paid view reads for one company. Throws SecUnavailable. */
export async function usDisclosures(cik: number, subs: Submissions, now: Date): Promise<UsDisclosures> {
  const today = etIso(now).slice(0, 10);
  const [to, lh, fin] = [
    await tenderOffers(subs.cik, subs.rows, today, LIMITS.tender_offers),
    await largeHoldings(subs.cik, subs.rows),
    await financialsFor(cik),
  ];
  return {
    company: { name: subs.name, cik: subs.cik, tickers: subs.tickers },
    tender_offers: to.tender_offers,
    older_tender_offers: to.older_offers,
    large_holdings: lh,
    current_reports: currentReports(subs.cik, subs.rows),
    financials: fin,
    source: {
      provider: SEC_SOURCE,
      filing_list: `https://data.sec.gov/submissions/CIK${subs.cik}.json`,
      pipeline: PIPELINE,
      processed_by:
        "onchain-stock-data — values are read from each filing as written (13D / 13G XML elements; tender-offer sentences quoted in as_written; 8-K items from EDGAR's own list). No model; a value not found is null.",
      times: "accepted_at: EDGAR acceptance time. published_at: when EDGAR made it public — the acceptance time, or 06:00 New York time on the filing date when the filing date is later than the day it was accepted (filed after 17:30). Both in America/New_York.",
      limits: LIMITS,
    },
  };
}
