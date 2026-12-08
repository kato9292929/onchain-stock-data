/** Small building blocks for the English docs pages (/docs/edinet, /x402, /edinet). */

export function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="font-outfit text-xl font-semibold text-[#0a1b33]">{title}</h2>
      <div className="space-y-3 text-sm leading-relaxed text-slate-600">{children}</div>
    </section>
  );
}

export function H3({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <h3 id={id} className="scroll-mt-20 pt-2 font-outfit text-base font-semibold text-[#0a1b33]">
      {children}
    </h3>
  );
}

export const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[12px] text-slate-800 break-all">{children}</code>
);

/**
 * A code block. `sample` marks a response as returned by the API: values from Japanese filings stay as written there
 * (names, document types, attribution), so the page's English-only check skips these blocks (data-sample).
 */
export function Pre({ children, label, sample }: { children: string; label?: string; sample?: boolean }) {
  return (
    <figure className="space-y-1">
      {label ? <figcaption className="text-[11px] uppercase tracking-wide text-slate-500">{label}</figcaption> : null}
      <pre
        {...(sample ? { "data-sample": "" } : {})}
        className="max-h-[520px] overflow-auto rounded-xl bg-slate-900 p-4 font-mono text-[12px] leading-relaxed text-slate-100 whitespace-pre-wrap break-words"
      >
        {children}
      </pre>
    </figure>
  );
}

export function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full min-w-[560px] text-left text-[13px]">
        <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100 align-top">
              {r.map((c, j) => (
                <td key={j} className="px-3 py-2">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Toc({ items }: { items: { id: string; label: string }[] }) {
  return (
    <nav aria-label="On this page" className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
      {items.map((i) => (
        <a key={i.id} href={`#${i.id}`} className="text-sky-700 hover:underline">
          {i.label}
        </a>
      ))}
    </nav>
  );
}

export const A = ({ href, children }: { href: string; children?: React.ReactNode }) => (
  <a href={href} className="break-words text-sky-700 hover:underline">
    {children ?? href}
  </a>
);

export const json = (v: unknown) => JSON.stringify(v, null, 2);
