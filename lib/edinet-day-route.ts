/**
 * The shape shared by the day endpoints that read documents (extraordinary, buybacks, tender-offers): ?date=,
 * the free counts in the 402, a day without such documents answered 200 for free, every document read from its
 * inline XBRL. Each route supplies the 書類種別コード, the price and what to return per document.
 */
import { NextRequest, NextResponse } from "next/server";
import { withSolanaUsdcMicroPaywallAt, withPublicCors, corsPreflight } from "./x402-route";
import { SOURCE_LABEL, EDITED_LABEL, type EdinetDoc } from "./edinet";
import { latestBusinessDay } from "./edinet-signals-day";
import { getCodeList, NAMES_EN_SOURCE } from "./edinet-codelist";
import { dayDocuments, docMeta, readAll, readDocument } from "./edinet-docs";

type Read = Awaited<ReturnType<typeof readDocument>>;

export function dayDocsRoute(opts: {
  path: string;
  codes: string[];
  units: string;
  pipeline: string;
  description: string;
  processedBy: string;
  shape: (read: Read, doc: EdinetDoc) => Record<string, unknown>;
}) {
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const dayFor = async (req: NextRequest): Promise<{ date: string } | { error: NextResponse }> => {
    const q = new URL(req.url).searchParams.get("date");
    if (q && !DATE.test(q)) return { error: NextResponse.json({ error: "bad_date", message: "date must be YYYY-MM-DD", date: q }, { status: 400 }) };
    try {
      const date = q ?? (await latestBusinessDay());
      if (!date) return { error: NextResponse.json({ error: "no_business_day", source: SOURCE_LABEL }, { status: 404 }) };
      return { date };
    } catch (err) {
      return { error: NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 }) };
    }
  };
  const counts = (date: string, docs: EdinetDoc[]) => {
    const by = new Map<string, number>();
    for (const d of docs) by.set(d.doc_type_code ?? "", (by.get(d.doc_type_code ?? "") ?? 0) + 1);
    return { date, total: docs.length, by_type: [...by].map(([doc_type_code, count]) => ({ doc_type_code, count })) };
  };
  const base = { source: SOURCE_LABEL, edited: EDITED_LABEL, processed_by: opts.processedBy, pipeline: opts.pipeline };

  const paidHandler = async (req: NextRequest): Promise<NextResponse> => {
    const d = await dayFor(req);
    if ("error" in d) return d.error;
    try {
      const docs = await dayDocuments(d.date, opts.codes);
      if (!docs.length) return NextResponse.json({ error: "no_documents", ...base, ...counts(d.date, docs) }, { status: 404 });
      const [names, read] = await Promise.all([getCodeList(), readAll(docs, (doc) => readDocument(doc.doc_id))]);
      const documents = read.map((r) => ({ ...docMeta(r.doc, names), ...(r.ok ? opts.shape(r.value, r.doc) : { read_error: r.error }) }));
      // Nothing could be read: nothing is sold.
      if (!read.some((r) => r.ok)) return NextResponse.json({ error: "documents_unreadable", ...base, ...counts(d.date, docs) }, { status: 502 });
      return NextResponse.json({ ...base, names_en_source: NAMES_EN_SOURCE, ...counts(d.date, docs), unreadable: read.filter((r) => !r.ok).length, documents });
    } catch (err) {
      return NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 });
    }
  };

  const paid = withSolanaUsdcMicroPaywallAt(paidHandler, {
    units: opts.units,
    description: opts.description,
    resourceOf: (req) => {
      const q = new URL(req.url).searchParams.get("date");
      return `${opts.path}${q ? `?date=${q}` : ""}`;
    },
  });

  const GET = async (req: NextRequest): Promise<NextResponse> => {
    const d = await dayFor(req);
    if ("error" in d) return withPublicCors(async () => d.error)(req);
    let docs: EdinetDoc[];
    try {
      docs = await dayDocuments(d.date, opts.codes);
    } catch (err) {
      return withPublicCors(async () =>
        NextResponse.json({ error: "edinet_unavailable", message: err instanceof Error ? err.message : "edinet error", source: SOURCE_LABEL }, { status: 502 }),
      )(req);
    }
    // None of these documents that day: answered for free, never charged.
    if (!docs.length) return withPublicCors(async () => NextResponse.json({ ...base, ...counts(d.date, docs), documents: [] }))(req);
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
      return new NextResponse(JSON.stringify({ ...body, free: { source: SOURCE_LABEL, ...counts(d.date, docs) } }), { status: 402, headers });
    }
    return res;
  };
  return { GET, OPTIONS: corsPreflight };
}
