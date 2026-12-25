/**
 * /api/edinet/erc7710/company/:code sells the company answer to ERC-7710 delegations, through MetaMask's
 * facilitator only, on a resource server of its own: the every-chain URL's accepts and facilitators are unchanged.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { NextRequest, NextResponse } = await import("next/server");
const x = await import("../../lib/x402.ts");
const e = await import("../../lib/x402-erc7710.ts");
const { MemoryClaims } = await import("../../lib/payment-claims.ts");

const FACILITATORS = ["0x254Db96F4C2e666E8A99c4cE96A8421E343b380a"];
const PAYER = "0x1111111111111111111111111111111111111111";
const TX = `0x${"ab".repeat(32)}`;
const OPTS = { units: "5000", description: "d", resourcePath: "/api/edinet/erc7710/company/:code" };
const URL_7203 = "https://osd.x402jp.com/api/edinet/erc7710/company/7203";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (h) => JSON.parse(Buffer.from(h, "base64").toString("utf8"));

function facilitator(calls, settle = async () => ({ success: true, transaction: TX, network: x.BASE_NETWORK, payer: PAYER }), networks = [x.BASE_NETWORK]) {
  return {
    getSupported: async () => ({
      kinds: networks.map((network) => ({ x402Version: 2, network, scheme: "exact", extra: { assetTransferMethods: ["eip3009", "erc7710"], facilitatorAddresses: FACILITATORS } })),
      extensions: [],
    }),
    verify: async (_p, r) => (calls.push(`verify ${r.network}`), { isValid: true, payer: PAYER }),
    settle: async (p, r) => (calls.push(`settle ${r.network}`), settle(p, r)),
  };
}
const ok = async () => NextResponse.json({ text: "body" });
const wall = (calls, { handler = ok, settle, claims = new MemoryClaims(), confirm } = {}) =>
  e.withErc7710Paywall(handler, OPTS, { server: e.erc7710ServerWith(facilitator(calls, settle)), claims: () => claims, confirm });
const get = (paid, payment, url = URL_7203) => paid(new NextRequest(url, payment ? { headers: { "PAYMENT-SIGNATURE": payment } } : {}));
async function paymentFor(paid) {
  const c = unb64((await get(paid)).headers.get("PAYMENT-REQUIRED"));
  return b64({ x402Version: 2, resource: c.resource, accepted: c.accepts[0], payload: { delegationManager: PAYER, permissionContext: "0x01", delegator: PAYER } });
}

test("the 402 has one accept: 0.005 USDC on Base by ERC-7710, naming the facilitator's addresses", async () => {
  const res = await get(wall([]));
  assert.equal(res.status, 402);
  const c = unb64(res.headers.get("PAYMENT-REQUIRED"));
  assert.equal(c.resource.url, URL_7203);
  assert.deepEqual(c.accepts, [
    {
      scheme: "exact",
      network: "eip155:8453",
      amount: "5000",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      payTo: "0xC67d94504696960bA0f2e7C3FeE703950734c00A",
      maxTimeoutSeconds: 300,
      extra: { name: "USD Coin", version: "2", assetTransferMethod: "erc7710", facilitatorAddresses: FACILITATORS },
    },
  ]);
});

test("its server is not the other URLs' server, and serves Base only", async () => {
  assert.notEqual(e.x402Erc7710Server, x.x402Server);
  const s = e.erc7710ServerWith(facilitator([], undefined, ["eip155:8453", "eip155:137"]));
  await s.initialize();
  assert.ok(s.getSupportedKind(2, "eip155:8453", "exact"));
  assert.equal(s.getSupportedKind(2, "eip155:137", "exact"), undefined);
});

test("a paid request is verified, answered and settled once; the settlement answers one request only", async () => {
  const calls = [];
  const paid = wall(calls);
  const p = await paymentFor(paid);
  const res = await get(paid, p);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: "body" });
  assert.equal(unb64(res.headers.get("PAYMENT-RESPONSE")).transaction, TX);
  assert.equal(res.headers.get("Cache-Control"), "no-store, private");
  assert.deepEqual(calls, ["verify eip155:8453", "settle eip155:8453"]);
  // A facilitator that answers the same settlement again does not give the data away again.
  const again = await get(paid, p);
  assert.equal(again.status, 409);
  assert.equal((await again.json()).error, "payment_used");
});

test("no data: 404 and no settle", async () => {
  const calls = [];
  const paid = wall(calls, { handler: async () => NextResponse.json({ error: "no_documents" }, { status: 404 }) });
  const res = await get(paid, await paymentFor(paid));
  assert.equal(res.status, 404);
  assert.deepEqual(calls, ["verify eip155:8453"]);
});

test("a failed settle never says nothing was charged; with a transaction that paid on chain, the data is sent", async () => {
  const thrown = wall([], { settle: async () => { throw new Error("timeout"); } });
  const r1 = await get(thrown, await paymentFor(thrown));
  assert.equal(r1.status, 503);
  const b1 = await r1.json();
  assert.equal(b1.error, "payment_unavailable");
  assert.doesNotMatch(b1.message, /nothing was charged/i);
  assert.match(b1.message, /check your account/);

  const failed = async () => ({ success: false, errorReason: "settlement_pending", transaction: TX, network: x.BASE_NETWORK, payer: PAYER });
  const landed = wall([], { settle: failed, confirm: async () => ({ status: "ok", detail: "paid", payer: PAYER, received: "5000" }) });
  const r2 = await get(landed, await paymentFor(landed));
  assert.equal(r2.status, 200);
  assert.deepEqual(await r2.json(), { text: "body" });
  assert.equal(unb64(r2.headers.get("PAYMENT-RESPONSE")).transaction, TX);

  const missing = wall([], { settle: failed, confirm: async () => ({ status: "unverified", detail: "not found", payer: null, received: null }) });
  const r3 = await get(missing, await paymentFor(missing));
  assert.equal(r3.status, 503);
  assert.equal((await r3.json()).transaction, TX);
});

test("both company URLs answer from the same code; a malformed code is 400 before any 402", async () => {
  const a = await import("../../app/api/edinet/company/[code]/route.ts");
  const b = await import("../../app/api/edinet/erc7710/company/[code]/route.ts");
  for (const [GET, url] of [[a.GET, "https://osd.x402jp.com/api/edinet/company/xx"], [b.GET, "https://osd.x402jp.com/api/edinet/erc7710/company/xx"]]) {
    const res = await GET(new NextRequest(url));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, "XX");
  }
});
