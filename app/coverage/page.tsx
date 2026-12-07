import Link from "next/link";
import { coverage } from "@/lib/coverage";
import { PUBLIC_BASE_URL } from "@/lib/x402";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Coverage — Onchain Stock Data",
  description: "How many names Onchain Stock Data carries, the date and source of each count, and what is free over MCP and what is paid per call.",
};

const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800 break-all">{children}</code>
);

export default async function CoveragePage() {
  const rows = await coverage();
  return (
    <div className="font-inter mx-auto max-w-[1100px] space-y-6 px-4 py-8 sm:px-6">
      <header className="space-y-2">
        <h1 className="font-outfit text-3xl font-semibold text-[#0a1b33]">Coverage</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-slate-600">
          What this site carries, counted from each source on the date shown. Free: the MCP server at{" "}
          <Code>{`${PUBLIC_BASE_URL}/api/mcp`}</Code> (search, lists and anything with a judgment). Paid: per-company facts per
          call over x402 (<Link href="/docs" className="text-sky-700 hover:underline">/docs</Link>). For information only; not
          investment advice.
        </p>
      </header>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[760px] text-left text-[13px]">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Coverage</th>
              <th className="px-4 py-3 text-right">Count</th>
              <th className="px-4 py-3">Counted on</th>
              <th className="px-4 py-3">Source</th>
              <th className="px-4 py-3">Free (MCP tools)</th>
              <th className="px-4 py-3">Paid (per call)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top">
            {rows.map((r) => (
              <tr key={r.id} id={r.id}>
                <td className="px-4 py-3 font-semibold text-slate-800">
                  {r.label}
                  {r.note && <div className="mt-1 text-[11px] font-normal text-slate-500">{r.note}</div>}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {r.count === null ? "—" : r.count.toLocaleString("en-US")}
                  <div className="text-[11px] text-slate-500">{r.unit}</div>
                </td>
                <td className="px-4 py-3 tabular-nums text-slate-600">{r.counted_on ?? "—"}</td>
                <td className="px-4 py-3 text-slate-600">
                  {r.source.url ? (
                    <a href={r.source.url} className="text-sky-700 hover:underline" rel="noreferrer">
                      {r.source.label}
                    </a>
                  ) : (
                    r.source.label
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">{r.free.map((t) => <Code key={t}>{t}</Code>)}</div>
                </td>
                <td className="px-4 py-3">
                  {r.paid.length ? (
                    <div className="flex flex-col gap-1">{r.paid.map((t) => <Code key={t}>{t}</Code>)}</div>
                  ) : (
                    <span className="text-slate-400">none</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-slate-500">
        A count shown as — could not be read from its source just now. The front page reads its numbers from the same place.
      </p>
    </div>
  );
}
