import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { rewriteAliases, MCP_ALIASES } from "../../lib/mcp-aliases.ts";

const call = (name, args) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
const params = (raw) => JSON.parse(raw).params;

test("old tool names are rewritten to the tool that took them over", () => {
  assert.deepEqual(params(rewriteAliases(call("stock_financials", { ticker: "NVDA", metric: "revenue" }))), {
    name: "stock_brief",
    arguments: { ticker: "NVDA", metric: "revenue", include: ["financials"] },
  });
  assert.deepEqual(params(rewriteAliases(call("stock_filings", { ticker: "NVDA", forms: ["8-K"] }))).arguments.include, ["filings"]);
  assert.equal(params(rewriteAliases(call("earnings_upcoming", { days: 7 }))).arguments.due_within_days, 7);
  assert.deepEqual(params(rewriteAliases(call("catalysts_list", { theme: "physical-ai", limit: 3 }))).arguments, { limit: 3, category: "physical-ai" });
  assert.equal(params(rewriteAliases(call("scoreboard_get", {}))).arguments.scoreboard, true);
  assert.deepEqual(params(rewriteAliases(call("neocloud_theme", { market: "jp" }))), { name: "theme_get", arguments: { theme: "neocloud-jp" } });
});

test("current names, other methods, batches and junk pass through", () => {
  const raw = call("selection_list", { limit: 3 });
  assert.equal(rewriteAliases(raw), raw);
  const list = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.equal(rewriteAliases(list), list);
  assert.equal(rewriteAliases('{"catalysts_list"'), '{"catalysts_list"');
  const batch = JSON.parse(rewriteAliases(`[${call("scoreboard_get", {})},${list}]`));
  assert.equal(batch[0].params.name, "selection_list");
  assert.equal(batch[1].method, "tools/list");
});

test("every alias targets a tool the server registers, and no alias is still registered", async () => {
  const src = await readFile(new URL("../../app/api/mcp/route.ts", import.meta.url), "utf8");
  const registered = [...src.matchAll(/registerTool\(\s*"(\w+)"/g)].map((m) => m[1]);
  assert.equal(registered.length, 14);
  for (const [old, fn] of Object.entries(MCP_ALIASES)) {
    assert.ok(!registered.includes(old), `${old} is merged, not registered`);
    assert.ok(registered.includes(fn({}).name), `${old} → ${fn({}).name} exists`);
  }
  assert.ok(!registered.includes("signal_get"));
});
