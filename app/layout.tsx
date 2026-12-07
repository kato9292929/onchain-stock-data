import type { Metadata } from "next";
import { Geist, Geist_Mono, Inter, Outfit, Sometype_Mono } from "next/font/google";
import "./globals.css";
import "./theme-dark.css";
import { SiteChrome } from "./components/site-chrome";
import { getLang } from "@/lib/i18n";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Inter — the landing page's UI font; shared here so detail pages match the top.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

// Sometype Mono — the one face of the site (PHOSPHOR look), variable 400–700.
const sometype = Sometype_Mono({
  variable: "--font-sometype",
  subsets: ["latin", "latin-ext"],
  display: "block",
});

// Outfit — the display face shared with agentpay.x402jp.com (headlines, big numbers).
const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Japanese Stock Market meets x402 — AI agent × Onchain",
  description:
    "Company filings and financials for every tokenized stock on Solana (xStocks, Ondo, Backpack Securities): SEC filings and XBRL financials for US companies, large-holding reports for Japan, each value with its source document. Agents pay per call in USDC on Solana (x402).",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const lang = await getLang();
  return (
    <html
      lang={lang}
      className={`${geistSans.variable} ${geistMono.variable} ${inter.variable} ${sometype.variable} ${outfit.variable} h-full antialiased`}
    >
      <head>
        <link
          rel="icon"
          type="image/svg+xml"
          href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='3' fill='%23101010'/%3E%3Cpath d='M8 3.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9zm0 2a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z' fill='%23ff8a3d'/%3E%3C/svg%3E"
        />
      </head>
      <body className="ph-site min-h-full flex flex-col">
        <SiteChrome lang={lang}>{children}</SiteChrome>
      </body>
    </html>
  );
}
