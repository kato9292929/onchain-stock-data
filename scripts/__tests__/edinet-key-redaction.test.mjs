// 2026-12-08: the EDINET API key (Subscription-Key, in the URL per API v2) showed in Vercel logs through Next's
// "Failed to set Next.js data cache for <url>" warning. EDINET is now fetched no-store and cached under a tag with no
// key; messages carrying the URL are redacted.
import { test } from "node:test";
import assert from "node:assert/strict";

const { redactEdinetUrl, edinetFetch } = await import("../../lib/edinet.ts");

test("the key is redacted wherever it appears", () => {
  const u = "https://api.edinet-fsa.go.jp/api/v2/documents.json?date=2026-06-25&type=2&Subscription-Key=abc123DEF";
  assert.equal(redactEdinetUrl(u), "https://api.edinet-fsa.go.jp/api/v2/documents.json?date=2026-06-25&type=2&Subscription-Key=***");
  assert.equal(redactEdinetUrl(`x ${u}&y=1 z`).includes("abc123DEF"), false);
});

test("EDINET is fetched no-store, and a failure message never carries the key", async () => {
  const seen = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => { seen.push(init); return new Response("{}", { status: 503 }); };
  try {
    await assert.rejects(
      edinetFetch("https://api.edinet-fsa.go.jp/api/v2/documents.json?date=2026-01-05&type=2&Subscription-Key=SECRETKEY", { revalidate: 60, tag: "t", want: "json", attempts: 1 }),
      (e) => !e.message.includes("SECRETKEY") && e.message.includes("Subscription-Key=***"),
    );
  } finally {
    globalThis.fetch = orig;
  }
  assert.equal(seen.length, 1);
  assert.equal(seen[0].cache, "no-store");
  assert.equal(seen[0].next, undefined);
});
