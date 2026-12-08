import Link from "next/link";
import { ENDPOINTS, MCP_URL, edinetCoverage, firstSentence } from "@/lib/edinet-doc-pages";
import { Code } from "../components/docs-ui";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "EDINET402 — Japanese company filings, paid per call",
  description: "Disclosure data for every listed Japanese company from EDINET (FSA Japan): tender offers, large shareholders, buybacks, extraordinary reports and 5-year financials as English text plus JSON, paid per call over x402.",
};

const n = (v: number | null, fallback: string) => (v == null ? fallback : v.toLocaleString("en-US"));

export default async function EdinetHome() {
  const cov = await edinetCoverage();
  const company = ENDPOINTS.find((e) => e.key === "company")!;
  const stats = [
    { value: n(cov.listed, "—"), label: `listed companies${cov.foreign ? ` (${cov.foreign} foreign)` : ""}` },
    { value: n(cov.reit, "—"), label: "J-REITs" },
    { value: "5", label: "kinds of filings: tender offers, large shareholdings, buybacks, extraordinary reports, annual reports" },
    { value: `${company.usdc} USDC`, label: `per company per call (or ${company.jpyc} JPYC)` },
  ];
  return (
    <div className="font-inter space-y-10">
      <header className="space-y-4 pt-4">
        <p className="text-xs uppercase tracking-wide text-slate-500">EDINET402 · alpha</p>
        <h1 className="max-w-3xl font-outfit text-3xl font-semibold leading-tight text-[#0a1b33] sm:text-5xl">
          Disclosure data for {n(cov.listed, "every")} listed Japanese companies, paid per call
        </h1>
        <p className="max-w-2xl text-base leading-relaxed text-slate-600">
          Tender offers, large shareholders, share buybacks, extraordinary reports and five years of financials, read from each company&apos;s filings on
          EDINET (Japan&apos;s FSA) and returned as English text plus JSON. Look up by securities code. No account, no API key.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <Link href="/docs/edinet#quickstart" className="rounded-full bg-[#0a1b33] px-5 py-2 text-sm font-medium text-white hover:opacity-90">Read the docs</Link>
          <Link href="/docs/edinet#pricing" className="rounded-full border border-slate-300 px-5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Pricing</Link>
          <Link href="/docs/edinet#mcp" className="rounded-full border border-slate-300 px-5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Free MCP server</Link>
          <Link href="/x402" className="rounded-full border border-slate-300 px-5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">How x402 works</Link>
        </div>
      </header>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <dt className="sr-only">{s.label}</dt>
            <dd className="font-outfit text-2xl font-semibold text-[#0a1b33]">{s.value}</dd>
            <dd className="mt-1 text-[13px] leading-snug text-slate-500">{s.label}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-slate-500">Counts from EDINET&apos;s code lists{cov.as_of ? `, as of ${cov.as_of}` : ""}.</p>

      <section className="space-y-3">
        <h2 className="font-outfit text-xl font-semibold text-[#0a1b33]">Try it</h2>
        <pre className="overflow-x-auto rounded-xl bg-slate-900 p-4 font-mono text-[12px] text-slate-100 whitespace-pre-wrap break-words">{`${company.curl}
# → 402 Payment Required: pay ${company.usdc} USDC (Solana) or ${company.jpyc} JPYC (Polygon), then send it again`}</pre>
        <p className="text-sm text-slate-600">
          Free for AI assistants: connect <Code>{MCP_URL}</Code> to search companies and list each one&apos;s recent events.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="font-outfit text-xl font-semibold text-[#0a1b33]">Endpoints</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {ENDPOINTS.map((e) => (
            <Link key={e.key} href={`/docs/edinet#ep-${e.key}`} className="block rounded-2xl border border-slate-200 bg-white p-4 shadow-sm hover:border-slate-400">
              <p className="font-mono text-[12px] text-sky-700">GET {e.path}</p>
              <p className="mt-1 text-[13px] leading-snug text-slate-600">{firstSentence(e.description)}</p>
              <p className="mt-2 text-[12px] text-slate-500">
                {e.usdc} USDC{e.jpyc ? ` · ${e.jpyc} JPYC` : ""}
              </p>
            </Link>
          ))}
        </div>
      </section>

      <p className="text-xs text-slate-500">
        Source: EDINET (Financial Services Agency, Japan), PDL1.0; edited by onchain-stock-data. Not affiliated with the FSA. Not investment advice.
      </p>
    </div>
  );
}
