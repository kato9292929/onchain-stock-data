import { coverage } from "@/lib/coverage";
import { EDINET_PRICE_UNITS, EDINET_PRICE_JPYC } from "@/lib/x402";
import { NOT_ADVICE } from "@/lib/free-notice";
import { Landing, type LandingFacts } from "./components/phosphor/landing";

export const dynamic = "force-dynamic";

/**
 * The front page (PHOSPHOR look): loader, the CRT dive, the four facts beside the 3D computer, then the sources.
 * The lists that used to live here are on their own pages (/coverage, /solana-stocks, /selection); the numbers come
 * from lib/coverage.ts so they always match /coverage.
 */
export default async function Home() {
  const rows = await coverage().catch(() => []);
  const row = (id: string) => rows.find((r) => r.id === id);
  const fmt = (n: number | null | undefined, fallback: string) => (n == null ? fallback : n.toLocaleString("en-US"));
  const edinet = row("edinet-listed");
  const solana = row("solana-all");

  const facts: LandingFacts = {
    edinetListed: fmt(edinet?.count, "3,812"),
    edinetAsOf: edinet?.counted_on ?? null,
    solanaStocks: fmt(solana?.count, "2,024"),
    solanaAsOf: solana?.counted_on ?? null,
    companyUsdc: (Number(EDINET_PRICE_UNITS.company) / 1e6).toString(),
    companyJpyc: EDINET_PRICE_JPYC.company,
    notAdvice: NOT_ADVICE,
  };
  return <Landing facts={facts} />;
}
