/**
 * The per-company document endpoints (extraordinary, buybacks, tender-offers): GET /api/edinet/{kind}/{code} returns a
 * company's documents of the kind, newest first, laid out to be read in a chat (docs/work-orders: 銘柄ごと・英語・チャット):
 *
 *   company   the company (English and Japanese names)
 *   overview  one line per document: date, type, an English headline built only from the filing's facts (taxonomy
 *             English labels, names from EDINET's code list, dates as written) — no model, no opinion
 *   documents each document's sections, English beside the Japanese original (machine translation, marked; numbers
 *             checked against the original, else Japanese only), and the numbers the form tags as displayed
 *   source    every id needed to check it (EDINET doc ids, URLs, XBRL elements) and the terms, in one place
 *
 * Size (AgentPay402 reads at most 100,000 characters; English runs about three times the Japanese): a document's
 * sections are packed into pages of at most PAGE_CHARS Japanese characters (?doc_id=&page=, same price); the list
 * response carries whole first pages up to INLINE_BUDGET Japanese characters in all, and links the rest. A section
 * longer than INLINE_CHARS is not cut: it is returned page by page on its own (?doc_id=&section=&page=).
 * No such document → 404 before payment. Investment trusts' reports (府令 030) are not returned where `excludeFunds`.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { withSolanaUsdcMicroPaywallAt, withPublicCors, corsPreflight } from "./x402-route";
import { SOURCE_LABEL, EDITED_LABEL, PDL_URL, getDocumentsForDate, secCodeFor, type EdinetDoc } from "./edinet";
import { getCodeList, nameEn, NAMES_EN_SOURCE, type CodeList } from "./edinet-codelist";
import { DOC_TYPE_EN, docMeta, readAll, readDocument, type DocSection } from "./edinet-docs";
import { fillName } from "./edinet-names";
import { chunks, defaultDeps, translate, TRANSLATION_MODEL, TRANSLATION_NOTE, type Translation } from "./edinet-translate";

type Read = Awaited<ReturnType<typeof readDocument>>;

/** Sections up to this many characters come with the document; longer ones page by page on their own. */
export const INLINE_CHARS = 6_000;
export const PAGE_CHARS = 8_000;
/** Japanese characters with text in one list response (with English at ~3x, well under 100,000 in all). */
export const INLINE_BUDGET = 12_000;
/** Translation inside the paid call stops here; the rest finishes after the response and is kept for the next buyer. */
const TRANSLATE_BUDGET_MS = 20_000;
const TSE_CODE = /^[0-9][0-9A-Z]{3}$/;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * A payment is signed against a recent blockhash and must settle within about a minute: what the free check found
 * and read is kept a while in this instance so the paid call does not redo it.
 */
const remembered = new Map<string, { at: number; value: Promise<unknown> }>();
function remember<T>(key: string, ttlMs: number, make: () => Promise<T>): Promise<T> {
  const hit = remembered.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = make();
  remembered.set(key, { at: Date.now(), value });
  value.catch(() => remembered.delete(key));
  if (remembered.size > 500) remembered.delete(remembered.keys().next().value!);
  return value;
}
const readRemembered = (docId: string) => remember(`doc:${docId}`, 30 * 60_000, () => readDocument(docId));

/** The company's documents of these 書類種別コード in the window, newest first (also as a tender offer's subject). */
export async function companyDocuments(
  code: string,
  opts: { codes: string[]; windowDays: number; asSubject?: boolean; excludeFunds?: boolean; names: CodeList | null; now?: Date; list?: (d: string) => Promise<EdinetDoc[]> },
): Promise<EdinetDoc[]> {
  const sec = secCodeFor(code);
  const list = opts.list ?? getDocumentsForDate;
  const now = opts.now ?? new Date();
  const out = new Map<string, EdinetDoc>();
  for (let start = 0; start < opts.windowDays; start += 5) {
    const dates: string[] = [];
    for (let i = start; i < Math.min(start + 5, opts.windowDays); i++) {
      const d = new Date(now);
      d.setUTCDate(now.getUTCDate() - i);
      dates.push(ymd(d));
    }
    for (const docs of await Promise.all(dates.map((d) => list(d)))) {
      for (const d of docs) {
        if (d.withdrawn || !d.doc_id || !d.doc_type_code || !opts.codes.includes(d.doc_type_code)) continue;
        // 特定有価証券 (investment trusts, other funds): not a company's report.
        if (opts.excludeFunds && d.ordinance_code === "030") continue;
        const subject = opts.asSubject && d.subject_edinet_code ? opts.names?.entries?.get(d.subject_edinet_code)?.code ?? null : null;
        // An investment corporation's documents carry no 証券コード: its code comes from the fund code list.
        const filer = !d.sec_code && d.edinet_code ? opts.names?.entries?.get(d.edinet_code)?.code ?? null : null;
        if (d.sec_code === sec || filer === code || subject === code) out.set(d.doc_id, d);
      }
    }
  }
  return [...out.values()].sort((a, b) => (b.submit_datetime ?? "").localeCompare(a.submit_datetime ?? ""));
}

/** The pages of a long section: whole lines, at most PAGE_CHARS each. Pure. */
export const pagesOf = (text: string) => chunks(text, PAGE_CHARS);

/** Japanese characters a section brings into a response (a long section is only a link to its own pages). Pure. */
const weight = (s: DocSection) => (s.text.length > INLINE_CHARS ? 0 : s.text.length);

/** A document's sections, in order, packed into pages of at most PAGE_CHARS Japanese characters. Pure. */
export function docPages(sections: DocSection[]): DocSection[][] {
  const pages: DocSection[][] = [];
  let cur: DocSection[] = [];
  let n = 0;
  for (const s of sections) {
    if (cur.length && n + weight(s) > PAGE_CHARS) {
      pages.push(cur);
      cur = [];
      n = 0;
    }
    cur.push(s);
    n += weight(s);
  }
  if (cur.length) pages.push(cur);
  return pages;
}

const translated = (t: Translation) => ({
  text_en: t.text_en,
  machine_translated: t.text_en != null,
  ...(t.text_en == null ? { english: t.status, ...(t.missing ? { numbers_not_carried_over: t.missing } : {}) } : {}),
});

export type ReadDoc = Read;
/** What a summary gets: the company's documents (newest first), the code list, and a reader (cached, EDINET-gentle). */
export interface SummaryContext {
  code: string;
  company: { code: string; name_en: string | null; name_ja: string | null; name_en_source?: string; name_romaji?: string };
  docs: EdinetDoc[];
  names: CodeList | null;
  read: (doc: EdinetDoc) => Promise<Read>;
  /** Read several, three at a time; one that cannot be read is null. */
  readMany: (docs: EdinetDoc[]) => Promise<Map<string, Read | null>>;
  now: Date;
}

export interface DocKind {
  /** The processed answer (the default). The documents as written stay available with ?sections=1. */
  summary?: (ctx: SummaryContext) => Promise<Record<string, unknown>>;
  /** English text built mechanically from the summary (put first in the response). */
  text?: (body: any) => string; // eslint-disable-line @typescript-eslint/no-explicit-any
  path: string;
  codes: string[];
  windowDays: number;
  maxDocuments: number;
  asSubject?: boolean;
  excludeFunds?: boolean;
  units: string;
  pipeline: string;
  description: string;
  processedBy: string;
  /** One English line from the filing's facts only (labels, names, dates). */
  headline: (read: Read, doc: EdinetDoc, names: CodeList | null) => string;
  /** The tagged numbers to show, if the form has any. */
  figures?: (read: Read) => Record<string, unknown>[];
  /** Short tagged items to show (report period, base dates), if any. */
  items?: (read: Read) => Record<string, unknown>[];
}

type FindKind = Pick<DocKind, "path" | "codes" | "windowDays" | "asSubject" | "excludeFunds">;
/** The company's documents of a kind (kept 10 minutes in this instance). */
const findFor = (kind: FindKind, code: string) =>
  remember(`find:${kind.path}:${code}`, 10 * 60_000, async () => {
    const names = await getCodeList();
    return { names, docs: await companyDocuments(code, { codes: kind.codes, windowDays: kind.windowDays, asSubject: kind.asSubject, excludeFunds: kind.excludeFunds, names }) };
  });
const company = (code: string, names: CodeList | null, docs: EdinetDoc[]) => {
  const own = docs.find((d) => d.sec_code === secCodeFor(code) || (!d.sec_code && !!d.edinet_code && names?.entries?.get(d.edinet_code)?.code === code));
  const entry = own?.edinet_code ? names?.entries?.get(own.edinet_code) : [...(names?.entries?.values() ?? [])].find((e) => e.code === code);
  return { code, name_en: entry?.name_en ?? (own ? nameEn(names, own.filer_name, own.edinet_code) : null), name_ja: entry?.name ?? own?.filer_name ?? null };
};
const readMany = async (list: EdinetDoc[]) => {
  const got = await readAll(list, (d) => readRemembered(d.doc_id));
  return new Map(got.map((g) => [g.doc.doc_id, g.ok ? g.value : null]));
};
const summarize = async (kind: Pick<DocKind, "summary">, code: string, names: CodeList | null, docs: EdinetDoc[]) => {
  const own = docs.find((d) => d.sec_code === secCodeFor(code) || (!d.sec_code && !!d.edinet_code && names?.entries?.get(d.edinet_code)?.code === code));
  const edinet = own?.edinet_code ?? [...(names?.entries?.entries() ?? [])].find(([, e]) => e.code === code)?.[0] ?? null;
  const named = await fillName({ ...company(code, names, docs), edinet_code: edinet }, names);
  delete named.edinet_code;
  return kind.summary!({ code, company: named as SummaryContext["company"], docs, names, read: (d) => readRemembered(d.doc_id), readMany, now: new Date() });
};

/** A kind's processed answer for a company without going through its paid route; null when it has no such document. */
export async function summaryFor(kind: FindKind & Pick<DocKind, "summary" | "text">, code: string) {
  const { names, docs } = await findFor(kind, code);
  if (!docs.length) return null;
  const body = await summarize(kind, code, names, docs);
  return { text: kind.text ? kind.text(body) : null, body };
}

export function codeDocsRoute(kind: DocKind) {
  const codeOf = (req: NextRequest) => {
    const seg = new URL(req.url).pathname.split("/").filter(Boolean);
    return decodeURIComponent(seg[seg.length - 1] ?? "").trim().toUpperCase();
  };
  const find = (code: string) => findFor(kind, code);
  const sourceBlock = (docs: { ref: string; doc: EdinetDoc; sections?: DocSection[] }[]) => ({
    provider: "EDINET (Financial Services Agency, Japan)",
    attribution: SOURCE_LABEL,
    terms: PDL_URL,
    edited: EDITED_LABEL,
    processed_by: kind.processedBy,
    pipeline: kind.pipeline,
    names_en: NAMES_EN_SOURCE,
    documents: docs.map(({ ref, doc, sections }) => ({
      ref,
      doc_id: doc.doc_id,
      doc_type_code: doc.doc_type_code,
      submitted: doc.submit_datetime,
      parent_doc_id: doc.parent_doc_id ?? null,
      url: docMeta(doc, null).source_url,
      ...(sections ? { sections: sections.map((s) => ({ title: s.label_en ?? s.label_ja, element_id: s.element_id })) } : {}),
    })),
  });

  const paidHandler = async (req: NextRequest): Promise<NextResponse> => {
    const url = new URL(req.url);
    const code = codeOf(req);
    const deps = defaultDeps();
    const deadline = Date.now() + TRANSLATE_BUDGET_MS;
    const background = (work: () => Promise<unknown>) => after(work);
    // Why English is missing, once per response (not on every section).
    const errors = new Set<string>();
    const translation = () => ({ model: TRANSLATION_MODEL, note: TRANSLATION_NOTE, ...(errors.size ? { errors: [...errors] } : {}) });
    const pageUrl = (doc: EdinetDoc, page: number) => `${kind.path}/${code}?doc_id=${doc.doc_id}&page=${page}`;
    const render = async (doc: EdinetDoc, s: DocSection) => {
      const local = s.element_id.split(":").pop()!;
      if (s.text.length > INLINE_CHARS) {
        return { title: s.label_en, title_ja: s.label_ja, chars: s.text.length, pages: pagesOf(s.text).length, page_url: `${kind.path}/${code}?doc_id=${doc.doc_id}&section=${local}&page=1` };
      }
      const t = await translate(`${doc.doc_id}:${local}:all`, s.text, deps, { deadline, background });
      if (t.reason) errors.add(t.reason);
      return { title: s.label_en, title_ja: s.label_ja, ...translated(t), text_ja: s.text };
    };
    try {
      const { names, docs } = await find(code);
      if (!docs.length) return NextResponse.json({ error: "no_documents", code, window_days: kind.windowDays, source: SOURCE_LABEL }, { status: 404 });

      const docId = url.searchParams.get("doc_id");
      const sectionId = url.searchParams.get("section");
      if (kind.summary && !docId && !sectionId && url.searchParams.get("sections") !== "1") {
        const body = await summarize(kind, code, names, docs);
        return NextResponse.json(kind.text ? { text: kind.text(body), ...body } : body);
      }
      // One page of a long section.
      if (docId && !sectionId) {
        // One page of a document: its sections in order, at most PAGE_CHARS Japanese characters.
        const doc = docs.find((d) => d.doc_id === docId);
        const read = doc ? await readRemembered(doc.doc_id) : null;
        const pages = read ? docPages(read.sections) : [];
        const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
        if (!doc || !read || page > pages.length) {
          return NextResponse.json({ error: "no_such_page", code, doc_id: docId, page, source: SOURCE_LABEL }, { status: 404 });
        }
        const meta = docMeta(doc, names);
        const sections = await Promise.all(pages[page - 1].map((s) => render(doc, s)));
        return NextResponse.json({
          company: company(code, names, docs),
          document: {
            ref: "D1",
            date: doc.submit_datetime?.slice(0, 10) ?? null,
            type: DOC_TYPE_EN[doc.doc_type_code ?? ""] ?? null,
            type_ja: meta.doc_type_name,
            headline: kind.headline(read, doc, names),
            ...("counterparty" in meta ? { counterparty: meta.counterparty } : {}),
            page,
            pages: pages.length,
            sections,
          },
          ...(page < pages.length ? { next_page: pageUrl(doc, page + 1) } : {}),
          translation: translation(),
          source: sourceBlock([{ ref: "D1", doc, sections: pages[page - 1] }]),
        });
      }
      if (docId || sectionId) {
        const doc = docs.find((d) => d.doc_id === docId);
        const read = doc ? await readRemembered(doc.doc_id) : null;
        const s = read?.sections.find((x) => x.element_id === sectionId || x.element_id.split(":").pop() === sectionId);
        const pages = s ? pagesOf(s.text) : [];
        const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
        if (!doc || !read || !s || page > pages.length) {
          return NextResponse.json({ error: "no_such_section", code, doc_id: docId, section: sectionId, page, source: SOURCE_LABEL }, { status: 404 });
        }
        const local = s.element_id.split(":").pop()!;
        const t = await translate(`${doc.doc_id}:${local}:p${page}of${pages.length}`, pages[page - 1], deps, { deadline, background });
        if (t.reason) errors.add(t.reason);
        return NextResponse.json({
          company: company(code, names, docs),
          document: { ref: "D1", date: doc.submit_datetime?.slice(0, 10) ?? null, type: DOC_TYPE_EN[doc.doc_type_code ?? ""] ?? null, type_ja: docMeta(doc, null).doc_type_name, headline: kind.headline(read, doc, names) },
          section: { title: s.label_en, title_ja: s.label_ja, page, pages: pages.length, ...translated(t), text_ja: pages[page - 1], chars: pages[page - 1].length },
          ...(page < pages.length ? { next_page: `${kind.path}/${code}?doc_id=${doc.doc_id}&section=${local}&page=${page + 1}` } : {}),
          translation: translation(),
          source: sourceBlock([{ ref: "D1", doc, sections: [s] }]),
        });
      }

      const shown = docs.slice(0, kind.maxDocuments);
      const read = await readAll(shown, (doc) => readRemembered(doc.doc_id));
      if (!read.some((r) => r.ok)) return NextResponse.json({ error: "documents_unreadable", code, source: SOURCE_LABEL }, { status: 502 });
      // Whole first pages, newest document first, while the response's budget lasts; the rest by link.
      let budget = INLINE_BUDGET;
      const plan = read.map((r) => {
        if (!r.ok) return { pages: [] as DocSection[][], shown: [] as DocSection[] };
        const pages = docPages(r.value.sections);
        const cost = (pages[0] ?? []).reduce((a, s) => a + weight(s), 0);
        const fits = cost <= budget;
        if (fits) budget -= cost;
        return { pages, shown: fits ? pages[0] ?? [] : [] };
      });
      const documents = await Promise.all(
        read.map(async (r, i) => {
          const ref = `D${i + 1}`;
          const meta = docMeta(r.doc, names);
          const head = {
            ref,
            date: r.doc.submit_datetime?.slice(0, 10) ?? null,
            type: DOC_TYPE_EN[r.doc.doc_type_code ?? ""] ?? null,
            type_ja: meta.doc_type_name,
          };
          if (!r.ok) return { ...head, headline: null, read_error: r.error };
          const { pages, shown } = plan[i];
          const sections = await Promise.all(shown.map((s) => render(r.doc, s)));
          const rest = shown.length ? (pages.length > 1 ? 2 : null) : pages.length ? 1 : null;
          return {
            ...head,
            headline: kind.headline(r.value, r.doc, names),
            ...("counterparty" in meta ? { counterparty: meta.counterparty } : {}),
            ...(kind.items ? { items: kind.items(r.value) } : {}),
            ...(kind.figures ? { figures: kind.figures(r.value) } : {}),
            pages: pages.length,
            sections,
            ...(rest ? { [rest === 1 ? "page_url" : "next_page"]: pageUrl(r.doc, rest) } : {}),
          };
        }),
      );
      return NextResponse.json({
        company: company(code, names, docs),
        overview: documents.map((d) => ({ date: d.date, type: d.type, headline: d.headline, ref: d.ref })),
        documents,
        ...(docs.length > shown.length
          ? { older: docs.slice(shown.length).map((d) => ({ date: d.submit_datetime?.slice(0, 10) ?? null, type: DOC_TYPE_EN[d.doc_type_code ?? ""] ?? null, doc_id: d.doc_id })) }
          : {}),
        translation: translation(),
        source: { ...sourceBlock(read.map((r, i) => ({ ref: `D${i + 1}`, doc: r.doc, sections: plan[i].shown }))), window_days: kind.windowDays, total: docs.length },
      });
    } catch (err) {
      return NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 });
    }
  };

  const paid = withSolanaUsdcMicroPaywallAt(paidHandler, {
    units: kind.units,
    description: kind.description,
    resourceOf: (req) => {
      const u = new URL(req.url);
      return `${u.pathname}${u.search}`;
    },
  });

  const GET = async (req: NextRequest): Promise<NextResponse> => {
    const code = codeOf(req);
    if (!TSE_CODE.test(code)) {
      return withPublicCors(async () => NextResponse.json({ error: "bad_code", message: "code must be a 4-character TSE code such as 7203 or 593A", code }, { status: 400 }))(req);
    }
    let docs: EdinetDoc[];
    let names: CodeList | null;
    try {
      ({ docs, names } = await find(code));
    } catch (err) {
      return withPublicCors(async () =>
        NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 }),
      )(req);
    }
    if (!docs.length) {
      return withPublicCors(async () =>
        NextResponse.json({ error: "no_documents", message: `No such documents by or on this company in the last ${kind.windowDays} days.`, code, source: SOURCE_LABEL }, { status: 404 }),
      )(req);
    }
    const res = await paid(req);
    if (res.status === 402 && res.headers.has("PAYMENT-REQUIRED")) {
      let body: Record<string, unknown> = {};
      try {
        body = (await res.clone().json()) as Record<string, unknown>;
      } catch {
        body = {};
      }
      const headers = new Headers(res.headers);
      headers.delete("content-length");
      headers.set("content-type", "application/json");
      const free = {
        source: SOURCE_LABEL,
        company: company(code, names, docs),
        window_days: kind.windowDays,
        total: docs.length,
        overview: docs.slice(0, kind.maxDocuments).map((d) => ({ date: d.submit_datetime?.slice(0, 10) ?? null, type: DOC_TYPE_EN[d.doc_type_code ?? ""] ?? null })),
      };
      return new NextResponse(JSON.stringify({ ...body, free }), { status: 402, headers });
    }
    return res;
  };
  return { GET, OPTIONS: corsPreflight };
}
