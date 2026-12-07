/**
 * /api/edinet/company sells in JPYC on Polygon as well as USDC on Solana.
 *
 * The JPYC accept must be the one the JPYC gateway (kato9292929/poc-jpyc-x402 src/payment.ts
 * buildRequirements) presents, so AgentPay402 pays it unchanged; Solana USDC stays first; the safety
 * valve rejects any drift; and a JPYC payment is settled only after the handler succeeded.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { x402ResourceServer } from "@x402/core/server";
import { registerExactEvmScheme } from "@x402/evm/exact/server";
import { registerExactSvmScheme } from "@x402/svm/exact/server";

const { NextRequest, NextResponse } = await import("next/server");
const x = await import("../../lib/x402.ts");
const { withX402AndInternal } = await import("../../lib/x402-route.ts");

const SOLANA = x.SOLANA_NETWORK;
const route = () => {
  const rc = x.buildSolanaOnlyRouteConfig(x.solanaUsdcUnits("5000"), "d", "/api/edinet/company/:code");
  return { ...rc, accepts: [...rc.accepts, x.jpycLeg("0.75")] };
};

function client(networks, calls) {
  return {
    getSupported: async () => ({ kinds: networks.map((network) => ({ x402Version: 2, network, scheme: "exact", extra: {} })), extensions: [] }),
    verify: async (_p, r) => (calls.push(`verify ${r.network}`), { isValid: true, payer: "0x1111111111111111111111111111111111111111" }),
    settle: async (_p, r) => (calls.push(`settle ${r.network}`), { success: true, transaction: "0xabc", network: r.network, payer: "0x1111111111111111111111111111111111111111" }),
  };
}

async function server(calls) {
  const s = new x402ResourceServer([client([x.POLYGON_NETWORK, SOLANA], calls)]);
  registerExactEvmScheme(s);
  registerExactSvmScheme(s);
  await s.initialize();
  return s;
}

test("0.75 JPYC is 750000000000000000 (18 decimals); bad amounts throw", () => {
  assert.equal(x.jpycAtomic("0.75"), "750000000000000000");
  assert.equal(x.jpycAtomic("2"), "2000000000000000000");
  assert.throws(() => x.jpycAtomic("7.5e-1"));
  assert.throws(() => x.jpycAtomic("-1"));
});

test("the JPYC requirement is the gateway's, field for field; Solana USDC stays first", async () => {
  const reqs = await (await server([])).buildPaymentRequirementsFromOptions(route().accepts, undefined);
  assert.equal(reqs[0].network, SOLANA);
  assert.equal(reqs[0].amount, "5000");
  const { extra, ...core } = reqs[1];
  assert.deepEqual(core, {
    scheme: "exact",
    network: "eip155:137",
    amount: "750000000000000000",
    asset: "0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29",
    payTo: "0xb04c275C85ddb34CdF1A6f48A4A749f969377a6e",
    maxTimeoutSeconds: 300,
  });
  // Exactly the gateway's extra — CDP rejected the payload when it also carried `resource`.
  assert.deepEqual(extra, { name: "JPY Coin", version: "1", assetTransferMethod: "eip3009" });
});

test("the safety valve passes the route and fails closed on any drift", () => {
  x.assertSolanaUsdcAndJpyc(route(), "5000", "0.75");
  const drift = (f) => {
    const rc = route();
    rc.accepts = rc.accepts.map((a) => ({ ...a, price: { ...a.price, extra: { ...a.price.extra } } }));
    f(rc.accepts);
    return () => x.assertSolanaUsdcAndJpyc(rc, "5000", "0.75");
  };
  assert.throws(drift((a) => a.reverse()), /x402 safety/, "JPYC first");
  assert.throws(drift((a) => (a[1].payTo = "0xC67d94504696960bA0f2e7C3FeE703950734c00A")), /x402 safety/, "other payTo");
  assert.throws(drift((a) => (a[1].price.amount = "75000000000000000")), /x402 safety/, "other amount");
  assert.throws(drift((a) => (a[1].network = "eip155:8453")), /x402 safety/, "other network");
  assert.throws(drift((a) => (a[1].price.extra.name = "JPYC")), /x402 safety/, "other EIP-712 name");
  assert.throws(drift((a) => (a[0].price.amount = "1")), /x402 safety/, "USDC amount");
  assert.throws(drift((a) => a.pop()), /x402 safety/, "one leg");
  assert.throws(drift((a) => (a[1].extra = { resource: "x" })), /x402 safety/, "extra.resource on the JPYC leg");
});

async function payJpyc(handler) {
  const calls = [];
  const s = await server(calls);
  const rc = route();
  const reqs = await s.buildPaymentRequirementsFromOptions(rc.accepts, undefined);
  const accepted = reqs[1];
  const header = Buffer.from(JSON.stringify({
    x402Version: 2,
    accepted,
    resource: { url: x.resourceUrl("/api/edinet/company/:code") },
    payload: { signature: "0x00", authorization: { from: "0x1111111111111111111111111111111111111111", to: accepted.payTo, value: accepted.amount, validAfter: "0", validBefore: "9999999999", nonce: `0x${"0".repeat(64)}` } },
  })).toString("base64");
  const paid = withX402AndInternal(handler, rc, s);
  const res = await paid(new NextRequest("https://osd.x402jp.com/api/edinet/company/2972", { headers: { "PAYMENT-SIGNATURE": header } }));
  return { res, calls };
}

test("a JPYC payment: verify → handler → settle on Polygon, then the body", async () => {
  const { res, calls } = await payJpyc(async () => NextResponse.json({ ok: true }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual(calls, ["verify eip155:137", "settle eip155:137"]);
});

test("a JPYC payment whose handler fails is not settled (not charged)", async () => {
  const { res, calls } = await payJpyc(async () => NextResponse.json({ error: "no_documents" }, { status: 404 }));
  assert.equal(res.status, 404);
  assert.deepEqual(calls, ["verify eip155:137"]);
});

test("the JPYC route refuses a description CDP would reject (over 500 characters)", async () => {
  const { withSolanaUsdcAndJpycPaywall, CDP_DESCRIPTION_MAX } = await import("../../lib/x402-route.ts");
  const handler = async () => NextResponse.json({ ok: true });
  const opts = (n) => ({ units: "5000", jpyc: "0.75", description: "x".repeat(n), resourcePath: "/api/edinet/company/:code" });
  assert.equal(CDP_DESCRIPTION_MAX, 500);
  assert.doesNotThrow(() => withSolanaUsdcAndJpycPaywall(handler, opts(500)));
  assert.throws(() => withSolanaUsdcAndJpycPaywall(handler, opts(501)), /CDP accepts at most 500/);
});
