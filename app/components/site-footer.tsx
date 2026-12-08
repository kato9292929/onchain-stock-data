const LINKS = [
  { href: "/docs/edinet", label: "Docs" },
  { href: "/x402", label: "x402" },
  { href: "/coverage", label: "Coverage" },
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
  { href: "/legal", label: "Commercial disclosure" },
  { href: "mailto:hello@x402jp.com", label: "Contact (hello@x402jp.com)" },
  { href: "https://github.com/kato9292929/onchain-stock-data", label: "GitHub" },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-slate-200 mt-12">
      <div className="max-w-6xl mx-auto px-6 py-8 text-xs text-slate-500 space-y-3">
        <p className="text-slate-800 font-bold">Disclaimer</p>
        <p>
          Information on this site is not investment advice. Prices, liquidity and
          holder figures are indicative — verify the latest values on the relevant
          exchange / chain before transacting.
        </p>
        <p>
          xStocks are tokenized stocks issued by Backed Finance and may be
          unavailable to residents of the US, UK, Canada, Australia, and EU
          jurisdictions — verify local eligibility before transacting.
        </p>
        <p className="pt-2 text-slate-500">
          Data sources: xStocks (Backed Finance) · Backpack IPOs Onchain
          (Superstate × Solana) · Jupiter · Helius · yfinance · alpha posts
          manually curated by the owner.
        </p>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} className="text-slate-600 hover:text-slate-900">
              {l.label}
            </a>
          ))}
        </nav>
        <p>© x402 Inc.</p>
      </div>
    </footer>
  );
}
