/**
 * Schedule 13D / 13G (5% beneficial ownership) as filed in XML. Since 2024-12-18 both are filed in EDGAR's
 * machine-readable form (primary_doc.xml); the values here are read from its fixed elements, never estimated:
 *
 *   13D  reportingPersonInfo: reportingPersonName / reportingPersonCIK / aggregateAmountOwned / percentOfClass /
 *        sole|sharedVotingPower / sole|sharedDispositivePower / typeOfReportingPerson; items1To7/item4/
 *        transactionPurpose (Item 4, purpose of transaction, in full); headerData/previousAccessionNumber
 *   13G  coverPageHeaderReportingPersonDetails: reportingPersonName / reportingPersonBeneficiallyOwnedAggregate-
 *        NumberOfShares / classPercent / …; designateRulePursuantThisScheduleFiled (13d-1(b), (c) or (d))
 *
 * The change from the previous filing compares each reporting person (by CIK, else by name) with the filing the
 * amendment names in previousAccessionNumber. An older (pre-XML, HTML) filing is not read: change null, said why.
 */
import { decodeEntities } from "./sec-filings";
import { archiveDir, secText } from "./sec-fetch";

export const XML_SINCE = "2024-12-18";

export interface ReportingPerson {
  name: string;
  cik: string | null;
  type: string | null;
  shares: string | null;
  percent_of_class: string | null;
  sole_voting: string | null;
  shared_voting: string | null;
  sole_dispositive: string | null;
  shared_dispositive: string | null;
}

export interface Schedule13 {
  schedule: "13D" | "13G";
  form: string;
  amendment_no: string | null;
  event_date: string | null;
  issuer: { name: string | null; cik: string | null; cusip: string | null };
  class_title: string | null;
  reporting_persons: ReportingPerson[];
  /** 13D Item 4 (Purpose of Transaction), as written. */
  purpose: string | null;
  /** 13G: the rule it is filed under (13d-1(b) / (c) / (d)). */
  rule: string[] | null;
  previous_accession: string | null;
}

const tag = (xml: string, name: string) => {
  const m = new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? decodeEntities(m[1]).trim() || null : null;
};
const tags = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`, "g"))].map((m) => decodeEntities(m[1]).trim());
/** "12092540.00" → "12092540"; "16.9" stays. Pure. */
const num = (s: string | null) => (s == null ? null : s.replace(/,/g, "").replace(/\.0+$/, "") || null);
/** MM/DD/YYYY → YYYY-MM-DD. Pure. */
const mdy = (s: string | null) => {
  const m = s ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s) : null;
  return m ? `${m[3]}-${m[1]}-${m[2]}` : s;
};

/** primary_doc.xml of a Schedule 13D or 13G (or /A) → its facts. null if it is neither. Pure. */
export function parseSchedule13(xml: string): Schedule13 | null {
  const form = tag(xml, "submissionType");
  if (!form || !/^SCHEDULE 13[DG]/.test(form)) return null;
  const is13D = form.startsWith("SCHEDULE 13D");
  const blocks = is13D ? tags(xml, "reportingPersonInfo") : tags(xml, "coverPageHeaderReportingPersonDetails");
  const persons: ReportingPerson[] = blocks.map((b) => ({
    name: tag(b, "reportingPersonName") ?? "",
    cik: tag(b, "reportingPersonCIK"),
    type: tag(b, "typeOfReportingPerson"),
    shares: num(is13D ? tag(b, "aggregateAmountOwned") : tag(b, "reportingPersonBeneficiallyOwnedAggregateNumberOfShares")),
    percent_of_class: num(is13D ? tag(b, "percentOfClass") : tag(b, "classPercent")),
    sole_voting: num(tag(b, "soleVotingPower")),
    shared_voting: num(tag(b, "sharedVotingPower")),
    sole_dispositive: num(tag(b, "soleDispositivePower")),
    shared_dispositive: num(tag(b, "sharedDispositivePower")),
  }));
  const item4 = is13D ? tag(xml, "item4") : null;
  const rules = is13D ? null : tags(xml, "designateRulePursuantThisScheduleFiled").filter(Boolean);
  return {
    schedule: is13D ? "13D" : "13G",
    form,
    amendment_no: tag(xml, "amendmentNo"),
    event_date: mdy(is13D ? tag(xml, "dateOfEvent") : tag(xml, "eventDateRequiresFilingThisStatement")),
    issuer: { name: tag(xml, "issuerName"), cik: tag(xml, "issuerCIK") ?? tag(xml, "issuerCik"), cusip: tag(xml, "issuerCusipNumber") },
    class_title: tag(xml, "securitiesClassTitle"),
    reporting_persons: persons,
    purpose: item4 ? tag(item4, "transactionPurpose") : null,
    rule: rules && rules.length ? rules : null,
    previous_accession: tag(xml, "previousAccessionNumber"),
  };
}

export interface PersonChange {
  name: string;
  percent_of_class: string | null;
  previous_percent_of_class: string | null;
  change_pct_points: string | null;
  shares: string | null;
  previous_shares: string | null;
  change_shares: string | null;
}

const same = (a: ReportingPerson, b: ReportingPerson) =>
  a.cik && b.cik ? Number(a.cik) === Number(b.cik) : a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

const diff = (a: string | null, b: string | null, dp: number) =>
  a != null && b != null && Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? (Number(a) - Number(b)).toFixed(dp) : null;

/** Each reporting person now against the same person in the previous filing (null previous → new). Pure. */
export function changes(now: Schedule13, prev: Schedule13 | null): PersonChange[] {
  return now.reporting_persons.map((p) => {
    const q = prev?.reporting_persons.find((x) => same(x, p)) ?? null;
    return {
      name: p.name,
      percent_of_class: p.percent_of_class,
      previous_percent_of_class: q?.percent_of_class ?? null,
      change_pct_points: q ? diff(p.percent_of_class, q.percent_of_class, 2) : null,
      shares: p.shares,
      previous_shares: q?.shares ?? null,
      change_shares: q ? diff(p.shares, q.shares, 0) : null,
    };
  });
}

export const xmlUrl = (cik: number | string, accession: string) => `${archiveDir(cik, accession)}/primary_doc.xml`;

/**
 * A 13D / 13G filing read from EDGAR (under any CIK it is filed under: the subject's folder serves it). The
 * previous filing is read too when the amendment names one, for the change. Throws SecUnavailable.
 */
export async function readSchedule13(cik: number | string, accession: string): Promise<{ doc: Schedule13; previous: Schedule13 | null; previous_note: string | null } | null> {
  const xml = await secText(xmlUrl(cik, accession));
  const doc = xml ? parseSchedule13(xml) : null;
  if (!doc) return null;
  // Written by the filer: used in a URL only when it is an accession number.
  if (doc.previous_accession && !/^\d{10}-\d{2}-\d{6}$/.test(doc.previous_accession)) {
    return { doc, previous: null, previous_note: "the previous accession number written in the filing is not well formed: change not computed" };
  }
  if (!doc.previous_accession) return { doc, previous: null, previous_note: doc.form.endsWith("/A") ? "the amendment names no previous filing" : null };
  const pxml = await secText(xmlUrl(cik, doc.previous_accession));
  const previous = pxml ? parseSchedule13(pxml) : null;
  return {
    doc,
    previous,
    previous_note: previous ? null : `previous filing ${doc.previous_accession} has no XML (filed before ${XML_SINCE} in HTML, or not found): change not computed`,
  };
}
