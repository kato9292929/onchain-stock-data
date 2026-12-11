/**
 * 2026-12-11 19:04Z: CDP settled a JPYC payment on Polygon (tx 0xf460d7…, status 1, 0.75 JPYC to payTo) but
 * answered "settlement_pending" (it could not read the receipt). @x402 dropped the body and the buyer, who had
 * paid, got 503. recoverPendingEvmSettle reads the chain and delivers when the transfer is there in full.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { NextRequest, NextResponse } = await import("next/server");
const { recoverPendingEvmSettle } = await import("../../lib/x402-route.ts");

const PAY_TO = "0xb04c275C85ddb34CdF1A6f48A4A749f969377a6e";
const JPYC = "0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29";
const FROM = "0xa13111a6a4bac4432c7626566fd93653d78deb4a";
const TX = "0xf460d71367861298ecd81a7a88a0acde3993e324ea00b48c6858c0fbff5661c2";
const REQ = { network: "eip155:137", payTo: PAY_TO, asset: JPYC, amount: "750000000000000000" };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

const paidReq = (network = "eip155:137") =>
  new NextRequest("https://osd.x402jp.com/api/solana-stocks/VTRSx?view=full", {
    headers: {
      "PAYMENT-SIGNATURE": b64({
        x402Version: 2,
        accepted: { scheme: "exact", network, amount: REQ.amount, asset: JPYC, payTo: PAY_TO },
        payload: { signature: "0x" + "11".repeat(65), authorization: { from: FROM, to: PAY_TO, value: REQ.amount, validAfter: "0", validBefore: "9999999999", nonce: "0x" + "22".repeat(32) } },
      }),
    },
  });
const failed = (receipt) => new NextResponse("{}", { status: 402, headers: { "PAYMENT-RESPONSE": b64(receipt) } });
const pending = { success: false, errorReason: "settlement_pending", payer: FROM, network: "eip155:137", transaction: TX };
const body = () => NextResponse.json({ resolved: { ticker: "VTRS" } });

test("settlement_pending + the transfer on chain → the body is delivered as settled", async () => {
  let asked;
  const out = await recoverPendingEvmSettle(failed(pending), paidReq(), body(), REQ, async (tx, want) => {
    asked = { tx, want };
    return { status: "ok", detail: "paid", payer: FROM, received: REQ.amount };
  });
  assert.equal(out.status, 200);
  assert.deepEqual(await out.json(), { resolved: { ticker: "VTRS" } });
  const r = JSON.parse(Buffer.from(out.headers.get("PAYMENT-RESPONSE"), "base64").toString());
  assert.equal(r.success, true);
  assert.equal(r.transaction, TX);
  assert.equal(asked.tx, TX);
  assert.equal(asked.want.from, FROM);
  assert.equal(asked.want.amount, REQ.amount);
  assert.equal(asked.want.payTo, PAY_TO);
  assert.equal(asked.want.nonce, "0x" + "22".repeat(32));
});

test("pending and unreadable on chain → 503 payment_pending naming the tx, never 'nothing was charged'", async () => {
  const out = await recoverPendingEvmSettle(failed(pending), paidReq(), body(), REQ, async () => ({ status: "unverified", detail: "rpc down", payer: null, received: null }));
  assert.equal(out.status, 503);
  const j = await out.json();
  assert.equal(j.error, "payment_pending");
  assert.equal(j.transaction, TX);
  assert.doesNotMatch(JSON.stringify(j), /[Nn]othing was charged/);
  assert.equal(out.headers.get("Retry-After"), null);
});

test("the chain check requires this authorization's nonce (the real 19:04Z receipt)", async () => {
  const { readEvmSettlement } = await import("../../lib/evm-confirm.ts");
  const pad = (a) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
  const NONCE = "0xfa39af5e86324e22f02458ed3e878918577d552da633e231d5699cf16ce372ab";
  const receipt = {
    status: "0x1",
    logs: [
      { address: JPYC.toLowerCase(), topics: ["0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5", pad(FROM), NONCE], data: "0x" },
      { address: JPYC.toLowerCase(), topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", pad(FROM), pad(PAY_TO)], data: "0x0a688906bd8b0000" },
    ],
  };
  const want = { payTo: PAY_TO, asset: JPYC, amount: REQ.amount, from: FROM };
  assert.equal(readEvmSettlement(receipt, { ...want, nonce: NONCE }).status, "ok");
  assert.equal(readEvmSettlement(receipt, { ...want, nonce: "0x" + "33".repeat(32) }).status, "mismatch");
  assert.equal(readEvmSettlement(receipt, want).status, "ok");
});

test("not delivered when the chain does not show the full transfer, or anything else is off", async () => {
  const ok = async () => ({ status: "ok", detail: "paid", payer: FROM, received: REQ.amount });
  for (const status of ["failed", "mismatch"]) {
    assert.equal(await recoverPendingEvmSettle(failed(pending), paidReq(), body(), REQ, async () => ({ status, detail: "x", payer: null, received: null })), null, status);
  }
  assert.equal(await recoverPendingEvmSettle(failed({ ...pending, errorReason: "insufficient_funds" }), paidReq(), body(), REQ, ok), null);
  assert.equal(await recoverPendingEvmSettle(failed({ ...pending, transaction: "0x12" }), paidReq(), body(), REQ, ok), null);
  assert.equal(await recoverPendingEvmSettle(failed({ ...pending, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" }), paidReq(), body(), REQ, ok), null);
  assert.equal(await recoverPendingEvmSettle(failed(pending), paidReq("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"), body(), REQ, ok), null);
  assert.equal(await recoverPendingEvmSettle(failed(pending), paidReq(), undefined, REQ, ok), null);
  // A challenge (402 with PAYMENT-REQUIRED) is not a failed settle.
  const challenge = failed(pending);
  challenge.headers.set("PAYMENT-REQUIRED", "x");
  assert.equal(await recoverPendingEvmSettle(challenge, paidReq(), body(), REQ, ok), null);
});
