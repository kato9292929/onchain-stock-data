/**
 * Production, 2026-12: /api/mcp POSTs answered 200 and then nothing until the function's 60 s ran out (only headers
 * sent). Reproduced here with the same mcp-handler: a tool that never finishes leaves the SSE stream open. With
 * guardTools the call answers an error result at the deadline and the stream closes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

const { createMcpHandler } = await import("mcp-handler");
const { guardTools, rpcLabel, withinDeadline } = await import("../../lib/mcp-deadline.ts");

const call = (name) =>
  new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { q: "x" } } }),
  });

function serverWith(guardMs) {
  return createMcpHandler(
    (server) => {
      if (guardMs) guardTools(server, guardMs);
      server.registerTool("stuck", { description: "never answers", inputSchema: { q: z.string() } }, () => new Promise(() => {}));
      server.registerTool("quick", { description: "answers", inputSchema: { q: z.string() } }, async ({ q }) => ({ content: [{ type: "text", text: `ok ${q}` }] }));
    },
    { serverInfo: { name: "t", version: "0" } },
  );
}

/** The body as text, or "open" if it has not closed within ms. */
async function bodyWithin(res, ms) {
  let timer;
  const open = new Promise((r) => (timer = setTimeout(() => r("open"), ms)));
  try {
    return await Promise.race([res.text(), open]);
  } finally {
    clearTimeout(timer);
  }
}

test("reproduced: without a deadline, a stuck tool's 200 never closes", async () => {
  const res = await serverWith(0)(call("stuck"));
  assert.equal(res.status, 200);
  assert.equal(await bodyWithin(res, 500), "open");
});

test("with the deadline, a stuck tool answers an error result and the stream closes", async () => {
  const res = await serverWith(150)(call("stuck"));
  assert.equal(res.status, 200);
  const body = await bodyWithin(res, 2000);
  assert.notEqual(body, "open");
  const msg = JSON.parse(body.split("\n").find((l) => l.startsWith("data: ")).slice(6));
  assert.equal(msg.result.isError, true);
  assert.match(msg.result.content[0].text, /took longer than/);
});

test("a tool that finishes in time answers exactly as before", async () => {
  const plain = await bodyWithin(await serverWith(0)(call("quick")), 2000);
  const guarded = await bodyWithin(await serverWith(150)(call("quick")), 2000);
  assert.equal(guarded, plain);
  assert.match(guarded, /ok x/);
});

test("the log names only the method and a registered tool, never arguments", () => {
  serverWith(150); // registers stuck / quick
  assert.deepEqual(rpcLabel(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "secret-name", arguments: { a: 1 } } })), { method: "tools/call", tool: "other" });
  assert.deepEqual(rpcLabel(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })), { method: "notifications/initialized", tool: "-" });
  assert.deepEqual(rpcLabel(JSON.stringify({ jsonrpc: "2.0", method: "evil method\nX" })), { method: "other", tool: "-" });
  assert.deepEqual(rpcLabel(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tasks/result" })), { method: "tasks/result", tool: "-" });
  assert.deepEqual(rpcLabel(JSON.stringify({ jsonrpc: "2.0", id: 9, result: {} })), { method: "response", tool: "-" });
  assert.deepEqual(rpcLabel("[]"), { method: "batch", tool: "-" });
  assert.deepEqual(rpcLabel("{nope"), { method: "unparsed", tool: "-" });
});

test("a tool's own error still propagates (not turned into a deadline)", async () => {
  await assert.rejects(withinDeadline("quick", async () => { throw new Error("boom"); }, 1000), /boom/);
});

test("each EDINET read carries a time limit", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../../lib/edinet.ts", import.meta.url), "utf8");
  assert.match(src, /fetch\(url, \{ cache: "no-store", signal: AbortSignal\.timeout\(EDINET_FETCH_TIMEOUT_MS\) \}\)/);
  const { EDINET_FETCH_TIMEOUT_MS } = await import("../../lib/edinet.ts");
  const { TOOL_DEADLINE_MS } = await import("../../lib/mcp-deadline.ts");
  assert.ok(EDINET_FETCH_TIMEOUT_MS < TOOL_DEADLINE_MS && TOOL_DEADLINE_MS < 60_000);
});
