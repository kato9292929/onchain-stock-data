"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { SiteFooter } from "./site-footer";

const NAV = [
  { href: "/edinet", label: "EDINET402" },
  { href: "/coverage", label: "Coverage" },
  { href: "/solana-stocks", label: "Solana stocks" },
  { href: "/selection", label: "Selection" },
  { href: "/x402", label: "x402" },
  { href: "/docs", label: "Docs" },
];

/**
 * The bar, padded main and footer for every route EXCEPT the home page ("/"), which ships its own
 * full-bleed chrome (the PHOSPHOR landing).
 */
export function SiteChrome({ children }: { children: React.ReactNode; lang: "en" | "ja" }) {
  const pathname = usePathname();
  if (pathname === "/") return <>{children}</>;

  return (
    <>
      <header className="ph-topbar">
        <Link href="/" className="ph-home">
          / HOME
        </Link>
        <nav aria-label="Site">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={pathname.startsWith(n.href) ? "page" : undefined}>
              / {n.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="flex-1 min-w-0 px-6 py-8 max-w-6xl w-full mx-auto">{children}</main>
      <SiteFooter />
    </>
  );
}
