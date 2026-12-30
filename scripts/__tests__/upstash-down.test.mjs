/**
 * 2026-12-30: Upstash refused every command (403, the free plan's monthly bandwidth spent). What a paid route does
 * then: x402 does not go on to verify or settle (the one-payment-one-URL claim cannot be read: 503, nothing moves),
 * and L402 issues no invoice (its delivery could not be recorded, so a paid credential would get nothing).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

process.env.RECEIPT_SIGNING_KEY ??= randomBytes(32).toString("base64url"); // test-only, throwaway
const { NextRequest, NextResponse } = await import("next/server");
const { withReceipts } = await import("../../lib/receipts.ts");
const { createReceiptSeller, MemoryStore } = await import("@x402jp/delivery-receipt-seller");
const { MemoryBlocklist } = await import("../../lib/payer-blocklist.ts");
const { claimStore } = await import("../../lib/payment-claims.ts");
const { l402DeliveryStore } = await import("../../lib/l402-store.ts");
const { withX402AndInternal } = await import("../../lib/x402-route.ts");
const { buildSolanaOnlyRouteConfig, solanaUsdcUnits } = await import("../../lib/x402.ts");
const { x402ResourceServer } = await import("@x402/core/server");
const { registerExactSvmScheme } = await import("@x402/svm/exact/server");

const UPSTASH = "https://upstash.test";
const ENV = { UPSTASH_REDIS_REST_URL: UPSTASH, UPSTASH_REDIS_REST_TOKEN: "t" };

/** Upstash answers 403 to everything; every other host is not expected. */
function upstashDown() {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push(String(url));
    if (String(url).startsWith(UPSTASH)) return new Response(JSON.stringify({ error: "ERR max requests limit exceeded" }), { status: 403 });
    throw new Error(`unexpected fetch ${url}`);
  };
  return { seen, restore: () => (globalThis.fetch = real) };
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const PAY_TO = "0xb04c275C85ddb34CdF1A6f48A4A749f969377a6e";
const JPYC = "0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29";
const REQ = { network: "eip155:137", payTo: PAY_TO, asset: JPYC, amount: "750000000000000000" };
const URL_A = "https://osd.x402jp.com/api/edinet/company/7203";

test("Upstash 403: an x402 payment does not reach verify or settle (503, nothing charged)", async () => {
  const net = upstashDown();
  try {
    const claims = claimStore("upstash", ENV);
    assert.ok(claims, "the production claim store");
    const deps = { seller: createReceiptSeller({ store: new MemoryStore() }), storeKind: "upstash", claims, blocklist: new MemoryBlocklist(), verify: async () => ({ status: "ok" }), defer: () => {}, log: () => {} };
    let paywalled = 0;
    const route = withReceipts(deps, { paywalled: async () => ((paywalled += 1), NextResponse.json({ ok: true })), requirement: REQ, resource: URL_A });
    const header = b64({
      x402Version: 2,
      accepted: { scheme: "exact", ...REQ },
      payload: { signature: "0x" + "11".repeat(65), authorization: { from: "0x" + "ab".repeat(20), to: PAY_TO, value: REQ.amount, validAfter: "0", validBefore: "9999999999", nonce: "0x" + "33".repeat(32) } },
    });
    const res = await route(new Request(URL_A, { headers: { "PAYMENT-SIGNATURE": header } }));
    assert.equal(res.status, 503);
    assert.equal(paywalled, 0, "verify and settle are never reached");
    assert.ok(net.seen.every((u) => u.startsWith(UPSTASH)), "no facilitator call");
  } finally {
    net.restore();
  }
});

test("Upstash 403: L402 issues no invoice (503), and the handler is not run", async () => {
  const net = upstashDown();
  try {
    const store = l402DeliveryStore(ENV);
    assert.ok(store, "the production delivery store");
    let invoices = 0;
    let handled = 0;
    const s = new x402ResourceServer([{ getSupported: async () => ({ kinds: [{ x402Version: 2, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", scheme: "exact", extra: { feePayer: "11111111111111111111111111111111" } }], extensions: [] }), verify: async () => ({}), settle: async () => ({}) }]);
    registerExactSvmScheme(s);
    await s.initialize();
    const r = withX402AndInternal(async () => ((handled += 1), NextResponse.json({ ok: true })), buildSolanaOnlyRouteConfig(solanaUsdcUnits("5000"), "t", "/api/edinet/company/7203"), s, {
      l402: "company",
      l402Deps: {
        config: () => ({ address: "osd@example.com", secret: Buffer.alloc(32, 1) }),
        priceSats: () => 11,
        fetchInvoice: async () => {
          invoices += 1;
          throw new Error("must not be asked");
        },
        now: () => 1_800_000_000,
        log: () => {},
        store: () => store,
        allowChallenge: () => true,
        note: () => {},
      },
    });
    const res = await r(new NextRequest(URL_A, { headers: { Authorization: "L402" } }));
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "payment_unavailable");
    assert.equal(invoices, 0, "no invoice");
    assert.equal(handled, 0, "nothing built for an invoice that is not issued");
  } finally {
    net.restore();
  }
});

test("Upstash 403: the catalyst list answers from the committed file, as before", async () => {
  const net = upstashDown();
  const keep = { url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN };
  Object.assign(process.env, ENV);
  try {
    const { readExternalCatalysts, readFileCatalysts } = await import("../../lib/external-catalysts.ts");
    const fromFile = await readFileCatalysts();
    const all = await readExternalCatalysts();
    assert.equal(all.length, fromFile.length);
    assert.ok(net.seen.some((u) => u.startsWith(UPSTASH)), "Upstash was asked (outside Next there is no shared cache)");
  } finally {
    net.restore();
    if (keep.url === undefined) delete process.env.UPSTASH_REDIS_REST_URL; else process.env.UPSTASH_REDIS_REST_URL = keep.url;
    if (keep.token === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN; else process.env.UPSTASH_REDIS_REST_TOKEN = keep.token;
  }
});
