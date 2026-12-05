/**
 * The per-company endpoints that read documents (extraordinary, buybacks, tender-offers): GET …/{code} returns that
 * company's documents of the kind in a window, newest first, each read from its inline XBRL (lib/edinet-docs.ts).
 *
 * - No such document in the window → 404 before any payment.
 * - A section longer than SECTION_INLINE_LIMIT characters (a tender offer's 買付け等の目的 runs past 100,000) is not cut:
 *   its text is left out of the list and fetched whole on its own, …/{code}?doc_id=…&section=…, at the same price.
 */
import { NextRequest, NextResponse } from "next/server";
import { withSolanaUsdcMicroPaywallAt, withPublicCors, corsPreflight } from "./x402-route";
import { SOURCE_LABEL, EDITED_LABEL, getDocumentsForDate, secCodeFor, type EdinetDoc } from "./edinet";
import { getCodeList, NAMES_EN_SOURCE, type CodeList } from "./edinet-codelist";
import { docMeta, readAll, readDocument } from "./edinet-docs";

type Read = Awaited<ReturnType<typeof readDocument>>;

export const SECTION_INLINE_LIMIT = 30_000;

/**
 * A payment is signed against a recent blockhash and must settle within about a minute. Scanning a year of daily
 * lists and reading the documents twice (the free check, then the paid call) ran past it ("BlockhashNotFound"), so
 * this instance keeps what it found and read for a while: the paid call reuses the free check's work.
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
const TSE_CODE = /^[0-9][0-9A-Z]{3}$/;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** The company's documents of these 書類種別コード in the window, newest first (also as the subject of a tender offer). */
export async function companyDocuments(
  code: string,
  opts: { codes: string[]; windowDays: number; asSubject?: boolean; names: CodeList | null; now?: Date; list?: (d: string) => Promise<EdinetDoc[]> },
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
        const subject = opts.asSubject && d.subject_edinet_code ? opts.names?.entries?.get(d.subject_edinet_code)?.code ?? null : null;
        if (d.sec_code === sec || subject === code) out.set(d.doc_id, d);
      }
    }
  }
  return [...out.values()].sort((a, b) => (b.submit_datetime ?? "").localeCompare(a.submit_datetime ?? ""));
}

export function codeDocsRoute(opts: {
  path: string;
  codes: string[];
  windowDays: number;
  maxDocuments: number;
  asSubject?: boolean;
  units: string;
  pipeline: string;
  description: string;
  processedBy: string;
  shape: (read: Read, doc: EdinetDoc) => Record<string, unknown>;
}) {
  const base = { source: SOURCE_LABEL, edited: EDITED_LABEL, processed_by: opts.processedBy, pipeline: opts.pipeline };
  const codeOf = (req: NextRequest) => {
    const seg = new URL(req.url).pathname.split("/").filter(Boolean);
    return decodeURIComponent(seg[seg.length - 1] ?? "").trim().toUpperCase();
  };
  const find = (code: string) =>
    remember(`find:${opts.path}:${code}`, 10 * 60_000, async () => {
      const names = await getCodeList();
      return { names, docs: await companyDocuments(code, { codes: opts.codes, windowDays: opts.windowDays, asSubject: opts.asSubject, names }) };
    });

  const paidHandler = async (req: NextRequest): Promise<NextResponse> => {
    const url = new URL(req.url);
    const code = codeOf(req);
    try {
      const { names, docs } = await find(code);
      if (!docs.length) return NextResponse.json({ error: "no_documents", code, window_days: opts.windowDays, source: SOURCE_LABEL }, { status: 404 });
      // One long section, whole.
      const docId = url.searchParams.get("doc_id");
      const section = url.searchParams.get("section");
      if (docId || section) {
        const doc = docs.find((d) => d.doc_id === docId);
        if (!doc || !section) return NextResponse.json({ error: "no_such_section", code, doc_id: docId, section, source: SOURCE_LABEL }, { status: 404 });
        const read = await readRemembered(doc.doc_id);
        const s = read.sections.find((x) => x.element_id === section || x.element_id.split(":").pop() === section);
        if (!s) return NextResponse.json({ error: "no_such_section", code, doc_id: docId, section, source: SOURCE_LABEL }, { status: 404 });
        return NextResponse.json({ ...base, requested_code: code, ...docMeta(doc, names), section: s });
      }
      const shown = docs.slice(0, opts.maxDocuments);
      const read = await readAll(shown, (doc) => readRemembered(doc.doc_id));
      if (!read.some((r) => r.ok)) return NextResponse.json({ error: "documents_unreadable", code, source: SOURCE_LABEL }, { status: 502 });
      const documents = read.map((r) => {
        const meta = docMeta(r.doc, names);
        if (!r.ok) return { ...meta, read_error: r.error };
        const shaped = opts.shape(r.value, r.doc) as { sections?: { element_id: string; text: string }[] };
        const sections = (shaped.sections ?? []).map((s) =>
          s.text.length > SECTION_INLINE_LIMIT
            ? { ...s, text: null, text_chars: s.text.length, section_url: `${opts.path}/${code}?doc_id=${r.doc.doc_id}&section=${encodeURIComponent(s.element_id.split(":").pop()!)}` }
            : { ...s, text_chars: s.text.length },
        );
        return { ...meta, ...shaped, sections };
      });
      return NextResponse.json({
        ...base,
        names_en_source: NAMES_EN_SOURCE,
        code,
        window_days: opts.windowDays,
        total: docs.length,
        shown: shown.length,
        // Older ones beyond maxDocuments: listed, not read.
        older: docs.slice(opts.maxDocuments).map((d) => docMeta(d, names)),
        section_inline_limit: SECTION_INLINE_LIMIT,
        documents,
      });
    } catch (err) {
      return NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 });
    }
  };

  const paid = withSolanaUsdcMicroPaywallAt(paidHandler, {
    units: opts.units,
    description: opts.description,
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
    try {
      docs = (await find(code)).docs;
    } catch (err) {
      return withPublicCors(async () =>
        NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 }),
      )(req);
    }
    // Nothing of this kind for the company in the window: 404 before any payment.
    if (!docs.length) {
      return withPublicCors(async () =>
        NextResponse.json({ error: "no_documents", message: `No such documents by or on this company in the last ${opts.windowDays} days.`, code, source: SOURCE_LABEL }, { status: 404 }),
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
      const free = { source: SOURCE_LABEL, code, window_days: opts.windowDays, total: docs.length, latest: docs[0]?.submit_datetime ?? null };
      return new NextResponse(JSON.stringify({ ...body, free }), { status: 402, headers });
    }
    return res;
  };
  return { GET, OPTIONS: corsPreflight };
}
