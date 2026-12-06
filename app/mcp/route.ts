import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { getCodeList } from "@/lib/edinet-codelist";
import { companyEvents, detailsPrice, detailsUrl, SOURCE_LINE } from "@/lib/edinet-events";
import { searchCompanies } from "@/lib/edinet-search";
import { allow, clientIp } from "@/lib/ip-limit";

/**
 * Free MCP server: Japanese companies' EDINET filings in English (https://osd.x402jp.com/mcp, Streamable HTTP, no auth).
 * Two read-only tools: search_company and get_company_events. The details of each event are the paid per-call
 * /api/edinet/company/{code} (x402, USDC on Solana). No model is called here, so a tool call costs nothing but EDINET
 * reads, which are cached; requests are limited per IP.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PER_MINUTE = 30;
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const say = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], ...(isError ? { isError: true } : {}) });
const nameOf = (r: { name_en: string | null; name_ja: string; name_romaji?: string }) =>
  r.name_en ? `${r.name_en} (${r.name_ja})` : `${r.name_ja}${r.name_romaji ? ` (${r.name_romaji})` : ""}`;

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      "search_company",
      {
        title: "Find a Japanese company",
        description:
          "Find a company listed in Japan by its securities code (e.g. 7203), English name (e.g. Toyota) or Japanese name (e.g. トヨタ). Returns up to 10 matches with the 4-character code and the English name from EDINET's code list (or the Japanese name with its reading in romaji when EDINET has no English name). Use the code with get_company_events.",
        inputSchema: { query: z.string().min(1).max(100).describe("Securities code, English name or Japanese name") },
        annotations: { title: "Find a Japanese company", ...RO },
      },
      async ({ query }) => {
        const rows = searchCompanies(await getCodeList(), query);
        if (!rows.length) return say(`No listed company in EDINET's code list matches "${query}".`);
        return say([`Companies matching "${query}": ${rows.length}`, "", ...rows.map((r) => `- ${r.code}: ${nameOf(r)}`), "", "Source: EDINET code list (Financial Services Agency, Japan), PDL1.0."].join("\n"));
      },
    );
    server.registerTool(
      "get_company_events",
      {
        title: "Recent events in a Japanese company's filings",
        description:
          `What has happened to a company listed in Japan, from its EDINET filings over the last 365 days, in English, newest first, one line each: tender offers by or for it, large shareholding reports (5% rule), share buybacks and extraordinary reports. Each line ends with the per-call URL that returns the details (tender-offer terms, holders and purposes, buyback progress, report contents, financials) for ${detailsPrice()} USDC via x402. Read mechanically from the filings; free.`,
        inputSchema: { code: z.union([z.string(), z.number().int()]).describe("4-character securities code, e.g. 7203 or 130A (use search_company to find it)") },
        annotations: { title: "Recent events in a Japanese company's filings", ...RO },
      },
      async ({ code }) => {
        const c = String(code).normalize("NFKC").trim().toUpperCase();
        if (!/^\d{3}[0-9A-Z]$/.test(c)) return say(`"${code}" is not a securities code (4 characters, e.g. 7203). Try search_company.`, true);
        try {
          const r = await companyEvents(c);
          if (!r) return say(`No EDINET filer has the securities code ${c}. Try search_company.`, true);
          return say(r.text);
        } catch (e) {
          return say(`EDINET could not be read just now (${e instanceof Error ? e.message : String(e)}); nothing is wrong with the request — try again shortly. Details: ${detailsUrl(c)}\n\n${SOURCE_LINE}`, true);
        }
      },
    );
  },
  { serverInfo: { name: "osd-edinet", version: "1.0.0" } },
);

async function limited(req: Request) {
  if (!allow(clientIp(req), PER_MINUTE))
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: `Rate limited: up to ${PER_MINUTE} requests a minute per client. Try again in a minute.` } }, { status: 429, headers: { "retry-after": "60" } });
  return handler(req);
}

export { limited as GET, limited as POST, limited as DELETE };
