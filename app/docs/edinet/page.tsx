import Link from "next/link";
import { EDITED_LABEL, PDL_URL, SOURCE_LABEL } from "@/lib/edinet";
import { detailsPrice } from "@/lib/edinet-events";
import { PUBLIC_BASE_URL } from "@/lib/x402";

export const metadata = {
  title: "EDINET in English — MCP and per-call API — Onchain Stock Data",
  description: "Read Japanese companies' EDINET filings in English: a free MCP server for each company's recent events, and a per-call x402 endpoint for the details.",
};

const MCP_URL = `${PUBLIC_BASE_URL}/api/mcp`;

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="font-outfit text-xl font-semibold text-[#0a1b33]">{title}</h2>
      <div className="space-y-3 text-sm leading-relaxed text-slate-600">{children}</div>
    </section>
  );
}
const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[12px] text-slate-800 break-all">{children}</code>
);
const Pre = ({ children }: { children: string }) => (
  <pre className="overflow-x-auto rounded-xl bg-slate-900 p-4 font-mono text-[12px] leading-relaxed text-slate-100 whitespace-pre-wrap">{children}</pre>
);

export default function EdinetDocsPage() {
  const price = detailsPrice();
  return (
    <div className="font-inter space-y-8">
      <header className="space-y-2">
        <h1 className="font-outfit text-3xl font-semibold text-[#0a1b33] sm:text-4xl">EDINET in English</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-slate-500">
          What is happening to a company listed in Japan, read from its filings on EDINET (the Financial Services Agency&apos;s disclosure
          system) and written in English. The list of events is free over MCP; the details of a company are {price} USDC (or 0.75 JPYC) per call over x402.
        </p>
      </header>

      <Section id="connect" title="Free: connect (MCP)">
        <p>
          Server URL: <Code>{MCP_URL}</Code> — Streamable HTTP, no sign-in (the data is public). In Claude: Customize → Connectors → Add
          custom connector, and paste the URL.
        </p>
        <p>All tools are read-only (readOnlyHint: true, destructiveHint: false). The same server also carries this site&apos;s other free tools.</p>
      </Section>

      <Section id="tools" title="Free: tools">
        <p>
          <Code>search_company</Code> — <b>query</b>: a securities code (7203), an English name (Toyota) or a Japanese name (トヨタ). Returns
          up to 10 listed companies with the 4-character code and the English name from EDINET&apos;s code list; when EDINET has no English
          name, the Japanese name with its reading in romaji.
        </p>
        <p>
          <Code>get_company_events</Code> — <b>code</b>: a 4-character securities code. Returns, in English, newest first and one line each,
          the company&apos;s events over the last 365 days: tender offers by or for it (including self tender offers), large shareholding
          reports (the 5% rule), share buybacks, and extraordinary reports with what they say (who replaced whom as representative director,
          each proposal&apos;s result and approval at a shareholders&apos; meeting, a major shareholder&apos;s ratio before and after, an
          auditor change, a significant event&apos;s date and profit-and-loss impact). Each line links the original filing on EDINET (free PDF)
          and ends with the per-call URL for the details.
        </p>
        <Pre>{`- 2026-11-06 Self tender offer by TOYOTA MOTOR CORPORATION (buying back its own shares): JPY 2,725 per share, period 2026-11-06 to 2026-12-07; open. Filing: https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZCQU.pdf. Details (${price} USDC): ${PUBLIC_BASE_URL}/api/edinet/company/7203`}</Pre>
        <p>Limits: get_company_events reads EDINET live (cached) and is limited per client to 30 calls a minute.</p>
      </Section>

      <Section id="details" title={`Paid: details per call (${price} USDC or 0.75 JPYC)`}>
        <p>
          <Code>GET {PUBLIC_BASE_URL}/api/edinet/company/{"{code}"}</Code> — paid with x402 (exact): {price} USDC on Solana, or 0.75 JPYC on Polygon (EIP-3009). One English text plus the
          same data as JSON:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Tender offers (365 days): offeror type and relation, price and its changes, premium as stated, period and extensions, settlement start, minimum and maximum, ownership before and after, the offeror side&apos;s holding in its latest large shareholding report, the minimum as a share of all voting rights, delisting and squeeze-out plans, the subject&apos;s latest opinion, competing offers, result.</li>
          <li>Large shareholders (365 days): holder, ratio now and before, purpose category, important proposals, borrowed funds, joint holders.</li>
          <li>Share buybacks (180 days): each resolution, cap, months bought, cumulative and progress.</li>
          <li>Extraordinary reports (365 days): the reasons and their contents as above.</li>
          <li>Financials: the latest annual securities report&apos;s five-year table, normalized keys, ratios (computed ones marked). <Code>?as_filed=1</Code> returns the table as filed.</li>
        </ul>
        <p>The other paid EDINET endpoints (USDC on Solana, x402 exact):</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><Code>GET /api/edinet/financials/{"{code}"}</Code> — the latest annual securities report&apos;s key figures (0.001 USDC).</li>
          <li><Code>GET /api/edinet/{"{code}"}</Code> — large shareholding reports on the company in the last 180 days (0.001 USDC).</li>
          <li><Code>GET /api/edinet/signals?date=YYYY-MM-DD</Code> — one day&apos;s large shareholding reports that match the published filters (0.01 USDC; free when none match).</li>
          <li><Code>GET /api/edinet/filings?date=YYYY-MM-DD</Code> — every document filed on EDINET that day (0.005 USDC; free when there are none).</li>
        </ul>
        <p>
          A request that fails before delivery (unknown code 404, EDINET unavailable 502) is not charged. Discovery:{" "}
          <Link href="/.well-known/x402.json" className="text-sky-700 hover:underline">/.well-known/x402.json</Link>; payment and receipts:{" "}
          <Link href="/docs#payment" className="text-sky-700 hover:underline">/docs</Link>.
        </p>
      </Section>

      <Section id="how" title="How it is read">
        <p>
          Numbers, dates and judgements are read mechanically from fixed fields of the filings (XBRL elements, the filings&apos; tables and
          headings); values computed here are marked with the formula. Company names: EDINET&apos;s English name, else the English name the
          company states in its own annual report, else the Japanese name with its reading in romaji. Titles and proposal names are put in
          English by a fixed table. Free text (reasons, explanations) is returned as written in Japanese.
        </p>
        <p>
          <b>Machine-translated fields are marked; the Japanese original prevails.</b> Where a field is machine-translated it says so
          (machine_translated: true) and its numbers are checked against the original.
        </p>
      </Section>

      <Section id="source" title="Source and license">
        <p>{SOURCE_LABEL}</p>
        <p>{EDITED_LABEL}</p>
        <p>
          Source: EDINET (Financial Services Agency, Japan), used under the Public Data License 1.0 (
          <a href={PDL_URL} className="text-sky-700 hover:underline">PDL1.0</a>). This site is not affiliated with the Financial Services Agency.
          It is information, not investment advice.
        </p>
      </Section>

      <Section id="data" title="Data handling">
        <p>
          The MCP server and the API need no account and collect no personal data. Tool inputs are a company name or code. The client IP
          address is used only in memory to apply the per-minute limit. Paid calls record the payment (transaction, amount, URL) to deliver
          and refetch the body. Requests pass through the hosting provider's (Vercel) standard request logs. No model is called for the MCP tools.
        </p>
      </Section>
    </div>
  );
}
