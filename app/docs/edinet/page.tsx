import Link from "next/link";
import { EDITED_LABEL, PDL_URL, SOURCE_LABEL } from "@/lib/edinet";
import { BASE, DECODED_402, ENDPOINTS, ERRORS, MCP_URL, OTHER_MCP_TOOLS, PAYMENT_ROWS, UPDATES, edinetCoverage } from "@/lib/edinet-doc-pages";
import { L402_REFETCH_DAYS, offeredSats } from "@/lib/l402";
import { A, Code, H3, Pre, Section, Table, Toc, json } from "../../components/docs-ui";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "EDINET402 docs — Japanese company filings per call",
  description:
    "Quickstart, pricing, endpoints with curl and JSON, errors, rate limits, coverage and the free MCP server for EDINET402: Japanese listed companies' EDINET filings, paid per call over x402.",
};

const TOC = [
  { id: "quickstart", label: "Quickstart" },
  { id: "pricing", label: "Pricing" },
  { id: "lightning", label: "Lightning (L402)" },
  { id: "endpoints", label: "Endpoints" },
  { id: "errors", label: "Errors" },
  { id: "rate-limits", label: "Rate limits" },
  { id: "coverage", label: "Coverage" },
  { id: "mcp", label: "MCP" },
  { id: "source", label: "Source & license" },
  { id: "data", label: "Data handling" },
  { id: "contact", label: "Contact & legal" },
];

const sats = (v: number | null) => (v == null ? "not offered yet" : `${v} sats`);

const n = (v: number | null, fallback = "—") => (v == null ? fallback : v.toLocaleString("en-US"));

export default async function EdinetDocsPage() {
  const cov = await edinetCoverage();
  const company = ENDPOINTS.find((e) => e.key === "company")!;
  return (
    <div className="font-inter space-y-8">
      <header className="space-y-3">
        <p className="text-xs uppercase tracking-wide text-slate-500">
          <Link href="/edinet" className="hover:underline">EDINET402</Link> / Docs
        </p>
        <h1 className="font-outfit text-3xl font-semibold text-[#0a1b33] sm:text-4xl">EDINET402 documentation</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-slate-600">
          Filings of Japanese listed companies from EDINET, the Financial Services Agency&apos;s disclosure system, as English text plus JSON.
          Paid per call over x402 (USDC on Solana, Base or Polygon, or JPYC on Polygon, for every endpoint), or in bitcoin over Lightning (L402) where a sats price is listed. No account and no API key.
        </p>
        <Toc items={TOC} />
      </header>

      <Section id="quickstart" title="Quickstart">
        <p>1. Ask for a company by its Tokyo Stock Exchange securities code. Without a payment the answer is 402 Payment Required:</p>
        <Pre label="Request">{company.curl}</Pre>
        <Pre label="Response (headers, shortened)">{`HTTP/2 402
content-type: application/json
payment-required: eyJ4NDAyVmVyc2lvbiI6Miwi…   (base64 JSON)`}</Pre>
        <p>
          2. The <Code>PAYMENT-REQUIRED</Code> header is base64 JSON. It lists four ways to pay, in this order: {company.usdc} USDC on Solana, {company.jpyc} JPYC on Polygon, {company.usdc} USDC on Base, {company.usdc} USDC on Polygon.
        </p>
        <Pre label="Decode it">{`curl -si ${BASE}/api/edinet/company/7203 | grep -i '^payment-required:' | cut -d' ' -f2 | tr -d '\\r' | base64 -d`}</Pre>
        <Pre label="Decoded (production, 2026-12-08)">{json(DECODED_402)}</Pre>
        <p>
          3. An x402 client signs one of these with your wallet and sends the same request again with a <Code>PAYMENT-SIGNATURE</Code> header.
          The answer is 200 with the data, a <Code>PAYMENT-RESPONSE</Code> header (the settlement transaction) and an <Code>X-Delivery-Receipt</Code>.
          Code and libraries: <Link href="/x402" className="text-sky-700 hover:underline">x402 payments</Link>.
        </p>
        <p>
          4. From an AI assistant with the AgentPay402 MCP server, ask in plain words, for example: <i>&ldquo;Buy Toyota&apos;s (7203) EDINET company data from
          osd.x402jp.com and pay in JPYC.&rdquo;</i> It finds the endpoint, gives you an approval link to sign in your own wallet, then shows the data.
        </p>
      </Section>

      <Section id="pricing" title="Pricing">
        <p>Per call. Nothing is charged when there is nothing to deliver or the call fails before delivery (see Errors).</p>
        <Table
          head={["Endpoint", "Returns", "USDC (Solana, Base, Polygon)", "JPYC (Polygon)", "Lightning (L402)", "When there is nothing"]}
          rows={PAYMENT_ROWS().map((r) => [
            <a key="p" href={`#ep-${r.key}`} className="font-mono text-[12px] text-sky-700 hover:underline">GET {r.path}</a>,
            r.returns,
            r.usdc,
            r.jpyc ?? "—",
            sats(offeredSats(r.key)),
            r.when_empty,
          ])}
        />
        <p>
          The same prices are in each 402 response and in <A href="/.well-known/x402.json">/.well-known/x402.json</A>.
        </p>
      </Section>

      <Section id="lightning" title="Lightning (L402)">
        <p>
          The EDINET endpoints can also be paid in bitcoin over Lightning with L402 (also accepted as LSAT), at the sats prices in the table above.
          An endpoint marked &ldquo;not offered yet&rdquo; answers only x402. Lightning is opt-in: a request without an <Code>Authorization</Code> header gets the x402 402 above and no invoice.
        </p>
        <p>1. Ask for a Lightning invoice by sending an empty L402 (or LSAT) Authorization header:</p>
        <Pre label="Request">{`curl -si ${BASE}/api/edinet/company/7203 -H 'Authorization: L402'`}</Pre>
        <Pre label="Response (headers, shortened)">{`HTTP/2 402
www-authenticate: LSAT macaroon="AgEE…", invoice="lnbc…"
www-authenticate: L402 macaroon="AgEE…", invoice="lnbc…"`}</Pre>
        <p>
          The body repeats the invoice, the macaroon, the amount in sats and the payment hash. If there is nothing to deliver (an unknown code, a date with no filings) the answer comes
          straight away, free, and no invoice is made.
        </p>
        <p>2. Pay the invoice with any Lightning wallet and keep the preimage it shows. Then send the same request with the macaroon and the preimage:</p>
        <Pre label="Request">{`curl -s ${BASE}/api/edinet/company/7203 -H 'Authorization: L402 <macaroon>:<preimage hex>'`}</Pre>
        <p>
          The macaroon is bound to the invoice&apos;s payment hash and to this exact path and query. The same credential returns the same delivery again, free, for {L402_REFETCH_DAYS} days;
          any other path, a wrong preimage or an expired macaroon is 401.
        </p>
      </Section>

      <Section id="endpoints" title="Endpoints">
        <p>
          Base URL <Code>{BASE}</Code>. All endpoints are GET and answer JSON. <b>company or financials:</b> {company.notes[0].replace(/^company or financials: /, "")}
        </p>
        {ENDPOINTS.map((e) => (
          <div key={e.key} id={`ep-${e.key}`} className="scroll-mt-20 space-y-3 border-t border-slate-200 pt-4">
            <H3>
              <span className="font-mono">GET {e.path}</span>
            </H3>
            <p>{e.description}</p>
            <p className="text-[13px]">
              Price: <b>{e.usdc} USDC</b> on Solana, Base or Polygon{e.jpyc ? <> or <b>{e.jpyc} JPYC</b> on Polygon</> : null}
              {offeredSats(e.key) != null ? <>, or <b>{offeredSats(e.key)} sats</b> over Lightning (L402)</> : null}. When there is nothing: {e.when_empty}.
            </p>
            <Table
              head={["Parameter", "In", "Type", "Required", "Description", "Example"]}
              rows={e.params.map((p) => [<Code key="n">{p.name}</Code>, p.in, p.type, p.required ? "yes" : "no", p.description, p.example])}
            />
            <Pre label="Request">{e.curl}</Pre>
            <Pre label={`Response 200 (paid; production, ${e.example_from}; shortened, … marks a cut)`} sample>
              {json(e.example)}
            </Pre>
            {e.also_returned.length ? (
              <p className="text-[13px]">
                Also returned, left out above for length: {e.also_returned.map((f, i) => <span key={f}>{i ? ", " : ""}<Code>{f}</Code></span>)} (provenance and the license notice).
              </p>
            ) : null}
            <Table
              head={["Field", "Type", "Description", "Example"]}
              rows={e.fields.map((f) => [<Code key="n">{f.name}</Code>, f.type, f.description, <span key="x" className="font-mono text-[12px] break-all">{f.example}</span>])}
            />
            {e.notes.length ? (
              <ul className="list-disc space-y-1 pl-5">
                {e.notes.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </Section>

      <Section id="errors" title="Errors">
        <p>Errors are JSON with an <Code>error</Code> code and usually a <Code>message</Code>. x402 settles a payment only after a 2xx answer is ready, so no error is charged.</p>
        <Table head={["HTTP", "error", "When", "Charged"]} rows={ERRORS.map((r) => [r.status, <Code key="e">{r.error}</Code>, r.when, r.charged])} />
      </Section>

      <Section id="rate-limits" title="Rate limits">
        <ul className="list-disc space-y-1 pl-5">
          <li>Paid endpoints: no per-client limit; each call is paid. A call that EDINET cannot serve in time answers 502 and is not charged.</li>
          <li>Free MCP server: <Code>get_company_events</Code> up to 30 calls a minute per client (429 with Retry-After: 60). The other tools have no set limit.</li>
          <li>Free company search (<Code>GET /api/edinet/search?q=</Code>): cached for an hour; no set limit.</li>
        </ul>
      </Section>

      <Section id="coverage" title="Coverage">
        <Table
          head={["What", "Count", "As of"]}
          rows={[
            ["Listed companies with a securities code (EDINET code list)", `${n(cov.listed)}${cov.foreign != null ? ` (including ${n(cov.foreign)} foreign companies)` : ""}`, cov.as_of ?? "—"],
            ["J-REITs (EDINET fund code list)", n(cov.reit), cov.as_of ?? "—"],
          ]}
        />
        <p>
          J-REITs: tender offers, large shareholding reports, buybacks and extraordinary reports are returned; financials are not (their table is not
          tagged item by item). Full counts by source: <Link href="/coverage" className="text-sky-700 hover:underline">/coverage</Link>.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          {UPDATES.map((u) => (
            <li key={u}>{u}</li>
          ))}
        </ul>
      </Section>

      <Section id="mcp" title="MCP (free)">
        <p>
          Server URL: <Code>{MCP_URL}</Code> — Streamable HTTP, no sign-in (the data is public). In Claude: Customize → Connectors → Add custom connector,
          and paste the URL. All tools are read-only (readOnlyHint: true, destructiveHint: false).
        </p>
        <p>
          <Code>search_company</Code> — <b>query</b>: a securities code (7203) or a company name in English or Japanese. Up to 10 listed companies with the
          4-character code and the English name from EDINET&apos;s code list; when EDINET has no English name, the Japanese name with its reading in romaji.
        </p>
        <p>
          <Code>get_company_events</Code> — <b>code</b>: a 4-character securities code. The company&apos;s events over the last 365 days in English, newest
          first, one line each: tender offers by or for it (including self tender offers), large shareholding reports (the 5% rule), share buybacks, and
          extraordinary reports with what they say. Each line links the original filing on EDINET (free PDF) and ends with the per-call URL for the details.
        </p>
        <Pre label="get_company_events 7203 (production, 2026-12-08; one line)">{`- 2026-12-08 Self tender offer by TOYOTA MOTOR CORPORATION (buying back its own shares): JPY 2,725 per share, period 2026-11-06 to 2026-12-07; result reported: completed. Filing: https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZMOJ.pdf. Details (${company.usdc} USDC): ${BASE}/api/edinet/company/7203`}</Pre>
        <p>
          The same server also has these free tools: {OTHER_MCP_TOOLS.map((t, i) => <span key={t}>{i ? ", " : ""}<Code>{t}</Code></span>)}.
          No model is called for the EDINET tools.
        </p>
      </Section>

      <Section id="source" title="Source & license">
        <p>Every response carries the attribution the Public Data License 1.0 (PDL1.0) asks for, in its original Japanese:</p>
        <div data-attribution="" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[13px]" lang="ja">
          <p>{SOURCE_LABEL}</p>
          <p>{EDITED_LABEL}</p>
        </div>
        <p>
          In English: the source is the EDINET site of the Financial Services Agency of Japan, used under PDL1.0 (<A href={PDL_URL}>license</A>); the data
          was edited and processed by onchain-stock-data (osd.x402jp.com). If you pass the data on, keep this attribution and say that it was edited.
        </p>
        <p>
          This service is not affiliated with or endorsed by the Financial Services Agency. Numbers are read mechanically from fixed fields of the filings;
          values computed here are marked with their formula. English names come from EDINET&apos;s code list or the company&apos;s own filings; titles and
          reasons are put in English by fixed tables; free text is returned as written in Japanese. The Japanese original prevails.
        </p>
        <p>
          <b>Not investment advice.</b> This is information only. It does not recommend buying or selling any security or tendering into any offer.
          Check the original filing before acting on it.
        </p>
      </Section>

      <Section id="data" title="Data handling">
        <p>
          The MCP server and the API need no account and collect no personal data. Tool inputs are a company name or code. The client IP address is used
          only in memory to apply the per-minute limit. Paid calls keep a record of the payment (transaction, network, payer, URL and the body delivered)
          for 8 days so the same body can be fetched again. Requests pass through the hosting provider&apos;s (Vercel) request logs. Details:{" "}
          <Link href="/privacy" className="text-sky-700 hover:underline">Privacy Policy</Link>.
        </p>
      </Section>

      <Section id="contact" title="Contact & legal">
        <p>
          x402 Inc. — <A href="mailto:hello@x402jp.com">hello@x402jp.com</A>.{" "}
          <Link href="/terms" className="text-sky-700 hover:underline">Terms of Service</Link> ·{" "}
          <Link href="/privacy" className="text-sky-700 hover:underline">Privacy Policy</Link> ·{" "}
          <Link href="/legal" className="text-sky-700 hover:underline">Commercial disclosure</Link>
        </p>
      </Section>
    </div>
  );
}
