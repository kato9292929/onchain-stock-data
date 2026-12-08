/**
 * One company, one call (/api/edinet/company/{code}): what its EDINET filings say — the latest annual report's figures,
 * its share buybacks, tender offers on or by it, and its extraordinary reports — as one English text, with the same
 * processed JSON as each kind's own endpoint. Everything is read mechanically (lib/edinet-text.ts); no model.
 */
import { SOURCE_LABEL, EDITED_LABEL, PDL_URL } from "./edinet";
import { financialsFor } from "./edinet-financials-body";
import { summaryFor } from "./edinet-code-docs-route";
import { BUYBACKS_KIND, TENDER_OFFERS_KIND, EXTRAORDINARY_KIND } from "./edinet-kinds";
import { financialsText, largeHoldersText, tenderOffersText } from "./edinet-text";
import { largeShareholders } from "./edinet-holders";
import { getCodeList, type CodeList } from "./edinet-codelist";
import { fillName } from "./edinet-names";

type Company = { code: string; name_en: string | null; name_ja: string | null; name_romaji?: string };

export class DigestUnavailable extends Error {}

/** A mistake in this code (not EDINET failing to answer): reported as such, never as edinet_unavailable. */
export function isCodeError(e: unknown): boolean {
  if (e instanceof ReferenceError || e instanceof SyntaxError || e instanceof RangeError) return true;
  // fetch() rejects with a TypeError ("fetch failed") when the network fails: that one is EDINET not answering.
  return e instanceof TypeError && !/fetch failed|network|terminated|socket|ECONN|ETIMEDOUT/i.test(e.message);
}

/**
 * The company named in the digest: from the first part that carries it, else from EDINET's code list by its TSE code
 * (a company whose only filings in the window are large shareholding reports on it), with the Japanese name kept and
 * its reading in romaji when the list has no English name. Never throws: a code the list does not have keeps the code.
 */
export async function digestCompany(code: string, fromParts: Company | undefined, names: CodeList | null): Promise<Company> {
  if (fromParts) return fromParts;
  const hit = [...(names?.entries?.entries() ?? [])].find(([, e]) => e.code === code);
  if (!hit) return { code, name_en: null, name_ja: null };
  const [edinet, e] = hit;
  const p = await fillName({ code, name_en: e.name_en, name_ja: e.name || null, edinet_code: edinet }, names).catch(() => null);
  const { edinet_code: _e, name_en_source: _s, ...c } = p ?? { code, name_en: e.name_en, name_ja: e.name || null }; // eslint-disable-line @typescript-eslint/no-unused-vars
  return c as Company;
}

export async function companyDigest(code: string, now = new Date()) {
  const parts = await Promise.allSettled([
    financialsFor(code),
    summaryFor(BUYBACKS_KIND, code),
    summaryFor(TENDER_OFFERS_KIND, code),
    summaryFor(EXTRAORDINARY_KIND, code),
    getCodeList().then((names) => largeShareholders(code, names)),
  ]);
  // A part EDINET could not serve: no answer (and nothing charged) rather than an incomplete one.
  const failed = parts.find((p) => p.status === "rejected") as PromiseRejectedResult | undefined;
  if (failed && isCodeError(failed.reason)) throw failed.reason;
  if (failed) throw new DigestUnavailable(failed.reason instanceof Error ? failed.reason.message : String(failed.reason));
  const [fin, bb, tob, esr, lh] = parts.map((p) => (p as PromiseFulfilledResult<unknown>).value) as [
    Awaited<ReturnType<typeof financialsFor>>,
    Awaited<ReturnType<typeof summaryFor>>,
    Awaited<ReturnType<typeof summaryFor>>,
    Awaited<ReturnType<typeof summaryFor>>,
    Awaited<ReturnType<typeof largeShareholders>>,
  ];
  if (!fin && !bb && !tob && !esr && !lh) return null;
  // Each offeror's side in the large-holding reports: the newest report where the offeror is the filer or a joint holder.
  if (tob && lh) {
    const key = (s: string | null | undefined) => (s ?? "").normalize("NFKC").replace(/\s+/g, "").replace(/株式会社|\(株\)/g, "");
    for (const c of (tob.body.tender_offers as Record<string, unknown>[]) ?? []) {
      const k = key((c.offeror as { name_ja: string | null }).name_ja);
      const listed = ((c.large_holding_report_filers as string[]) ?? []).map(key).filter(Boolean);
      const keys = [k, ...listed].filter(Boolean);
      if (!keys.length) continue;
      const names = (f: (typeof lh.filings)[number]) => [key(f.holder.name_ja), ...f.joint_holders.map((j) => key(j.name))];
      const hit = lh.filings.find((f) => names(f).some((n) => keys.includes(n)));
      if (hit)
        c.offeror_side_in_large_holding_report = {
          filed: hit.filed,
          filer: hit.holder,
          ratio_pct: hit.ratio_pct,
          holders: hit.joint_holders.length || 1,
          offeror_is: !k ? "not named" : key(hit.holder.name_ja) === k ? "the filer" : names(hit).includes(k) ? "a joint holder" : "not named",
        };
    }
    tob.text = tenderOffersText(tob.body as Parameters<typeof tenderOffersText>[0]);
  }
  // An investment corporation's summary table carries no tagged figures: only stray statement items would show.
  const finEmpty = !!fin && ["revenue", "net_income_parent", "total_assets"].every((k) => !fin.figures[k]);
  const company = await digestCompany(
    code,
    (fin?.company ?? (bb?.body.company as Company) ?? (tob?.body.company as Company) ?? (esr?.body.company as Company)) as Company | undefined,
    await getCodeList().catch(() => null),
  );
  const name = company.name_en || company.name_ja || code;
  const part = (title: string, text: string | null, none: string) => `## ${title}\n\n${text ?? none}`;
  const text = [
    `# ${name} (${code}) — from its filings on EDINET (Japan's FSA), as of ${now.toISOString().slice(0, 10)}`,
    part("Tender offers (last 365 days)", tob?.text ?? null, "No tender offer by or for this company in the last 365 days."),
    part("Large shareholders (last 365 days)", lh ? largeHoldersText(lh) : null, "No large shareholding report on this company in the last 365 days."),
    part("Share buybacks (last 180 days)", bb?.text ?? null, "No share buyback status report in the last 180 days."),
    part("Extraordinary reports (last 365 days)", esr?.text ?? null, "No extraordinary report in the last 365 days."),
    part(
      "Financials (latest annual securities report)",
      fin && !finEmpty ? financialsText(fin) : null,
      fin ? "Not yet read for this kind of filer (an investment corporation's table is not tagged item by item)." : "No annual securities report in the last 400 days.",
    ),
    "Source: EDINET (Financial Services Agency, Japan), PDL1.0. Numbers are the filings' own or computed from them where marked; no model is used.",
  ].join("\n\n");
  const strip = (b: Record<string, unknown> | undefined) => {
    if (!b) return null;
    const { company: _c, ...rest } = b; // eslint-disable-line @typescript-eslint/no-unused-vars
    return rest;
  };
  return {
    text,
    company,
    financials: finEmpty ? null : strip(fin ?? undefined),
    buybacks: strip(bb?.body),
    tender_offers: strip(tob?.body),
    large_shareholders: lh,
    extraordinary: strip(esr?.body),
    source: {
      provider: "EDINET (Financial Services Agency, Japan)",
      attribution: SOURCE_LABEL,
      terms: PDL_URL,
      edited: EDITED_LABEL,
      processed_by:
        "onchain-stock-data — その銘柄の最新の有価証券報告書・自己株券買付状況報告書・公開買付の書類・臨時報告書を、それぞれの口（financials / buybacks / tender-offers / extraordinary）と同じ処理で読み、1 つの英文と JSON にまとめたもの。モデルは使っていない。",
      pipeline: "edinet-company-v1",
    },
  };
}
