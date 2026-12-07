/**
 * The MCP tools merged on 2026-12-07 (21 → 14) keep answering under their old names: a tools/call to an old name is
 * rewritten into a call to the tool that took it over, before the MCP handler sees it. The old names are not listed
 * by tools/list. Pure.
 */
type Args = Record<string, unknown>;
type Alias = (args: Args) => { name: string; arguments: Args };

const CATEGORIES = new Set(["weekly", "us-stocks", "neocloud", "physical-ai", "jp-sectors"]);

export const MCP_ALIASES: Record<string, Alias> = {
  stock_financials: (a) => ({ name: "stock_brief", arguments: { ...pick(a, ["ticker", "metric", "period", "limit"]), include: ["financials"] } }),
  stock_filings: (a) => ({ name: "stock_brief", arguments: { ...pick(a, ["ticker", "forms", "limit"]), include: ["filings"] } }),
  earnings_upcoming: (a) => ({ name: "selection_list", arguments: { due_within_days: a.days ?? 14, limit: 200 } }),
  catalysts_list: (a) => ({
    name: "selection_list",
    arguments: {
      ...pick(a, ["from", "to", "ticker", "limit"]),
      ...(typeof a.theme === "string" && CATEGORIES.has(a.theme) ? { category: a.theme } : {}),
    },
  }),
  scoreboard_get: () => ({ name: "selection_list", arguments: { category: "physical-ai", scoreboard: true, limit: 1 } }),
  neocloud_theme: (a) => ({ name: "theme_get", arguments: { theme: a.market === "jp" ? "neocloud-jp" : "neocloud-us" } }),
};

function pick(a: Args, keys: string[]): Args {
  return Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
}

function rewriteOne(msg: unknown): unknown {
  if (!msg || typeof msg !== "object") return msg;
  const m = msg as { method?: unknown; params?: { name?: unknown; arguments?: unknown } };
  if (m.method !== "tools/call" || typeof m.params?.name !== "string") return msg;
  const alias = MCP_ALIASES[m.params.name];
  if (!alias) return msg;
  const args = m.params.arguments && typeof m.params.arguments === "object" ? (m.params.arguments as Args) : {};
  return { ...m, params: { ...m.params, ...alias(args) } };
}

/** The request body with every tools/call to an old name rewritten; anything else is returned unchanged. */
export function rewriteAliases(raw: string): string {
  if (!Object.keys(MCP_ALIASES).some((n) => raw.includes(`"${n}"`))) return raw;
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return raw;
  }
  return JSON.stringify(Array.isArray(body) ? body.map(rewriteOne) : rewriteOne(body));
}
