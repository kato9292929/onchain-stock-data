/**
 * One day's documents of a kind (臨時報告書, 自己株券買付状況報告書, 公開買付), each read from its inline XBRL
 * (type=1): the sections it tags, as written (plain text, tables as tab-separated lines), and the numbers and dates
 * it tags. Nothing is summarized, translated or inferred; labels are the EDINET taxonomy's
 * (lib/edinet-form-elements.json, built by scripts/taxonomy/build-form-elements.py).
 */
import { fetchXbrlZip, getDocumentsForDate, type EdinetDoc } from "./edinet";
import { parseIxbrl, parseIxText } from "./edinet-ixbrl";
import { nameEn, type CodeList } from "./edinet-codelist";
import { DOC_TYPE_NAMES } from "./edinet-filings";
import forms from "./edinet-form-elements.json";

interface FormElement {
  label_ja: string;
  label_en: string;
  type: string;
  forms: string[];
}
const BY_LOCAL = new Map<string, FormElement>();
for (const [id, e] of Object.entries(forms.elements as Record<string, FormElement>)) {
  const local = id.split(":")[1];
  if (!BY_LOCAL.has(local)) BY_LOCAL.set(local, e);
}
export const labelsOf = (elementId: string) => {
  const e = BY_LOCAL.get(elementId.split(":").pop() ?? "");
  return { label_ja: e?.label_ja ?? null, label_en: e?.label_en ?? null };
};

/** 臨時報告書: the 提出事由 elements (one per 号 of 開示府令 19 条 2 項 / 3 項), by local name. */
export const ESR_REASONS = new Set(
  Object.entries(forms.elements as Record<string, FormElement>)
    .filter(([id, e]) => e.forms.includes("esr") && id.endsWith("TextBlock") && !/CoverPage|ReasonForFiling/.test(id))
    .map(([id]) => id.split(":")[1]),
);

/** English names of the document types these endpoints return (OSD's wording, fixed; not machine-translated). */
export const DOC_TYPE_EN: Record<string, string> = {
  "180": "Extraordinary report",
  "190": "Amended extraordinary report",
  "220": "Share buyback status report",
  "230": "Amended share buyback status report",
  "240": "Tender offer registration statement",
  "250": "Amended tender offer registration statement",
  "260": "Tender offer withdrawal notice",
  "270": "Tender offer result report",
  "280": "Amended tender offer result report",
  "290": "Position statement (subject company's opinion)",
  "300": "Amended position statement",
  "310": "Answers to questions report",
  "320": "Amended answers to questions report",
};

const tse = (sec: string | null | undefined) => (sec ? sec.replace(/^(\d{3}[0-9A-Z])0$/, "$1") : null);

export interface DocSection {
  element_id: string;
  label_ja: string | null;
  label_en: string | null;
  text: string;
}

/** What one document tags: its text blocks as written, its other text / date items, and its numbers. */
export async function readDocument(docId: string) {
  const zip = await fetchXbrlZip(docId);
  const { strFromU8 } = await import("fflate");
  const sections: DocSection[] = [];
  const items: { element_id: string; label_ja: string | null; label_en: string | null; context: string; value: string }[] = [];
  const numbers: { element_id: string; label_ja: string | null; label_en: string | null; context: string; value: string | null; display: string; row_heading: string; column_heading: string }[] = [];
  const seen = new Map<string, DocSection>();
  const files = Object.keys(zip).filter((n) => /PublicDoc\/.+_ixbrl\.htm$/.test(n)).sort();
  for (const n of files) {
    const html = strFromU8(zip[n]);
    for (const t of parseIxText(html, n)) {
      const key = `${t.name}|${t.contextRef}`;
      if (t.name.startsWith("jpdei_cor:")) continue;
      const had = seen.get(key);
      if (had) {
        // The same element again (e.g. an empty copy first): keep the text, add a different one after it.
        if (t.text && !had.text.includes(t.text)) had.text = had.text ? `${had.text}\n${t.text}` : t.text;
        continue;
      }
      const labels = labelsOf(t.name);
      if (/TextBlock$/.test(t.name)) {
        if (/CoverPage/.test(t.name)) continue;
        const sec = { element_id: t.name, ...labels, text: t.text };
        seen.set(key, sec);
        sections.push(sec);
      } else {
        seen.set(key, { element_id: t.name, ...labels, text: t.text });
        items.push({ element_id: t.name, ...labels, context: t.contextRef, value: t.text });
      }
    }
    for (const f of parseIxbrl(html, n)) {
      numbers.push({ element_id: f.name, ...labelsOf(f.name), context: f.contextRef, value: f.value, display: f.display, row_heading: f.row_heading, column_heading: f.column_heading });
    }
  }
  return { sections, items, numbers };
}

export function docMeta(d: EdinetDoc, names: CodeList | null) {
  const subject = d.subject_edinet_code ? names?.entries?.get(d.subject_edinet_code) ?? null : null;
  return {
    code: tse(d.sec_code),
    company_name: d.filer_name,
    company_name_en: nameEn(names, d.filer_name, d.edinet_code),
    edinet_code: d.edinet_code,
    // EDINET's 対象 EDINET コード names the other side: the subject company on the offeror's documents (240-280), the
    // tender offeror on the subject company's (意見表明報告書 290/300, 対質問回答報告書 310/320).
    ...(d.subject_edinet_code
      ? {
          counterparty: {
            role: ["290", "300", "310", "320"].includes(d.doc_type_code ?? "") ? "tender_offeror" : "subject_company",
            edinet_code: d.subject_edinet_code,
            code: subject?.code ?? null,
            name: subject?.name ?? null,
            name_en: subject?.name_en ?? null,
          },
        }
      : {}),
    doc_type_code: d.doc_type_code,
    doc_type_name: d.doc_type_code ? DOC_TYPE_NAMES[d.doc_type_code] ?? null : null,
    doc_description: d.doc_description,
    submit_datetime: d.submit_datetime,
    doc_id: d.doc_id,
    parent_doc_id: d.parent_doc_id ?? null,
    source_url: `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${encodeURIComponent(d.doc_id)}.pdf`,
  };
}

/** The day's documents of these 書類種別コード, withdrawn and duplicates left out, oldest first. */
export async function dayDocuments(date: string, codes: string[]) {
  const seen = new Map<string, DocSection>();
  return (await getDocumentsForDate(date))
    .filter((d) => {
      if (d.withdrawn || !d.doc_id || seen.has(d.doc_id) || !d.doc_type_code || !codes.includes(d.doc_type_code)) return false;
      seen.add(d.doc_id);
      return true;
    })
    .sort((a, b) => (a.submit_datetime ?? "").localeCompare(b.submit_datetime ?? ""));
}

/** Read every document, a few at a time (EDINET answers bursts with 429); a document that cannot be read is listed. */
export async function readAll<T>(docs: EdinetDoc[], read: (d: EdinetDoc) => Promise<T>) {
  const out: ({ doc: EdinetDoc } & ({ ok: true; value: T } | { ok: false; error: string }))[] = [];
  for (let i = 0; i < docs.length; i += 3) {
    out.push(
      ...(await Promise.all(
        docs.slice(i, i + 3).map(async (doc) => {
          try {
            return { doc, ok: true as const, value: await read(doc) };
          } catch (e) {
            return { doc, ok: false as const, error: e instanceof Error ? e.message : String(e) };
          }
        }),
      )),
    );
  }
  return out;
}
