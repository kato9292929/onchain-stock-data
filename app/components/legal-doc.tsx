import Link from "next/link";

/** Shared layout for /legal, /terms and /privacy (Japanese text, plain reading width). */
export function LegalDoc({ title, enacted, children }: { title: string; enacted?: string; children: React.ReactNode }) {
  return (
    <div lang="ja" className="mx-auto max-w-[820px] space-y-6 px-4 py-10 text-[14px] leading-relaxed text-slate-700 sm:px-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-[#0a1b33]">{title}</h1>
        {enacted ? <p className="text-xs text-slate-500">制定日：{enacted}</p> : null}
      </header>
      <div className="space-y-6">{children}</div>
      <nav className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-200 pt-4 text-xs">
        <Link href="/legal" className="text-sky-700 hover:underline">特定商取引法に基づく表記</Link>
        <Link href="/terms" className="text-sky-700 hover:underline">利用規約</Link>
        <Link href="/privacy" className="text-sky-700 hover:underline">プライバシーポリシー</Link>
      </nav>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-[#0a1b33]">{title}</h2>
      {children}
    </section>
  );
}

export function Ol({ items }: { items: React.ReactNode[] }) {
  return (
    <ol className="list-decimal space-y-1 pl-6">
      {items.map((it, i) => (
        <li key={i}>{it}</li>
      ))}
    </ol>
  );
}

export const X402_JSON = "https://osd.x402jp.com/.well-known/x402.json";

export const A = ({ href, children }: { href: string; children?: React.ReactNode }) => (
  <a href={href} className="break-all text-sky-700 hover:underline">
    {children ?? href}
  </a>
);

/** 制定日 (the day these pages were first published). */
export const LEGAL_ENACTED = "2026年12月8日";
