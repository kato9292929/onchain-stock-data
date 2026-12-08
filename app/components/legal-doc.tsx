import Link from "next/link";

/**
 * Shared layout for the legal pages: /terms and /privacy (English, the Japanese versions prevail), /ja/terms and
 * /ja/privacy (Japanese), and /legal (the Act on Specified Commercial Transactions notice, Japanese and English side by side).
 */
export function LegalDoc({
  title,
  enacted,
  lang = "en",
  other,
  children,
}: {
  title: string;
  enacted?: string;
  lang?: "en" | "ja";
  /** The same document in the other language. */
  other?: { href: string; label: string };
  children: React.ReactNode;
}) {
  const ja = lang === "ja";
  return (
    <div lang={lang} {...(ja ? { "data-ja-legal": "" } : {})} className="mx-auto max-w-[820px] space-y-6 px-0 py-6 text-[14px] leading-relaxed text-slate-700 sm:px-2">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-[#0a1b33]">{title}</h1>
        {enacted ? <p className="text-xs text-slate-500">{ja ? `制定日：${enacted}` : `Effective: ${enacted}`}</p> : null}
        {other ? (
          <p className="text-xs">
            <Link href={other.href} className="text-sky-700 hover:underline">
              {other.label}
            </Link>
          </p>
        ) : null}
      </header>
      <div className="space-y-6">{children}</div>
      <nav className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-200 pt-4 text-xs">
        {(ja
          ? [
              ["/legal", "特定商取引法に基づく表記"],
              ["/ja/terms", "利用規約"],
              ["/ja/privacy", "プライバシーポリシー"],
            ]
          : [
              ["/legal", "Commercial disclosure"],
              ["/terms", "Terms of Service"],
              ["/privacy", "Privacy Policy"],
            ]
        ).map(([href, label]) => (
          <Link key={href} href={href} className="text-sky-700 hover:underline">
            {label}
          </Link>
        ))}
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

/** 制定日 / effective date (the day these pages were first published). */
export const LEGAL_ENACTED = "2026年12月8日";
export const LEGAL_ENACTED_EN = "December 8, 2026";

/** The English versions' precedence clause. */
export const JA_PREVAILS = "This English version is provided for convenience. If it differs from the Japanese version, the Japanese version prevails.";
