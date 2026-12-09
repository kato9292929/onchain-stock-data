// 2026-12-08/09: CDP's supported fetch answered 401 and PayAI's TLS handshake was reset at cold starts, dropping
// JPYC/Polygon (or the whole route) for that instance. The fetch is retried with fresh auth headers.
import { test } from "node:test";
import assert from "node:assert/strict";

const { getSupportedWithRetry } = await import("../../lib/x402.ts");
const OK = { kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:137" }], extensions: [], signers: {} };

test("a transient failure is retried and the kinds load", async () => {
  let calls = 0;
  const inner = { getSupported: async () => { if (++calls < 3) throw new Error("Facilitator getSupported failed (401): Unauthorized"); return OK; } };
  assert.equal(await getSupportedWithRetry(inner, "CDP", [1, 1]), OK);
  assert.equal(calls, 3);
});

test("a lasting failure still throws after the retries", async () => {
  let calls = 0;
  const inner = { getSupported: async () => { calls++; throw new Error("ECONNRESET"); } };
  await assert.rejects(getSupportedWithRetry(inner, "PayAI", [1, 1]), /ECONNRESET/);
  assert.equal(calls, 3);
});
