/**
 * C2 (2026-12-25): a failed settle is never answered "Nothing was charged" before the chain is read.
 *   2026-12-11 19:04Z: CDP settled a JPYC payment on Polygon (tx 0xf460d7…) but answered "settlement_pending";
 *   the buyer had paid and got 503. Any failure now reads the chain for this payment first:
 *   paid → the body; not_paid (can never land) → 503 nothing charged; unknown → 503 payment_checking and a
 *   pending delivery a signed refetch resolves later.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

process.env.RECEIPT_SIGNING_KEY ??= randomBytes(32).toString("base64url"); // test-only, throwaway
const { NextRequest, NextResponse } = await import("next/server");
const { recoverFailedSettle } = await import("../../lib/x402-route.ts");
const { evmLanding, pendingFrom } = await import("../../lib/settle-recovery.ts");
const { readEvmSettlement, AUTHORIZATION_USED_TOPIC } = await import("../../lib/evm-confirm.ts");
const { withReceipts, pendingRecord } = await import("../../lib/receipts.ts");
const { createReceiptSeller, MemoryStore } = await import("@x402jp/delivery-receipt-seller");
const { MemoryBlocklist } = await import("../../lib/payer-blocklist.ts");
const { evmRefetchSig } = await import("./refetch-sign.mjs");
const { MemoryClaims } = await import("../../lib/payment-claims.ts");

const PAY_TO = "0xb04c275C85ddb34CdF1A6f48A4A749f969377a6e";
const JPYC = "0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29";
const FROM = "0xa13111a6a4bac4432c7626566fd93653d78deb4a";
const TX = "0xf460d71367861298ecd81a7a88a0acde3993e324ea00b48c6858c0fbff5661c2";
const NONCE = "0x" + "22".repeat(32);
const REQ = { network: "eip155:137", payTo: PAY_TO, asset: JPYC, amount: "750000000000000000" };
const URL_A = "https://osd.x402jp.com/api/solana-stocks/VTRSx?view=full";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const NOW = 1_800_000_000;

const header = (from = FROM, validBefore = String(NOW + 300)) =>
  b64({
    x402Version: 2,
    accepted: { scheme: "exact", network: "eip155:137", amount: REQ.amount, asset: JPYC, payTo: PAY_TO },
    payload: { signature: "0x" + "11".repeat(65), authorization: { from, to: PAY_TO, value: REQ.amount, validAfter: "0", validBefore, nonce: NONCE } },
  });
const paidReq = (h = header()) => new NextRequest(URL_A, { headers: { "PAYMENT-SIGNATURE": h } });
const failed = (receipt) => new NextResponse("{}", { status: 402, headers: receipt ? { "PAYMENT-RESPONSE": b64(receipt) } : {} });
const body = () => NextResponse.json({ resolved: { ticker: "VTRS" } });
const pendingReceipt = { success: false, errorReason: "settlement_pending", payer: FROM, network: "eip155:137", transaction: TX };
const timeout = { success: false, errorReason: "unexpected_settle_error", network: "eip155:137" };

/** A stub chain: authorizationState, the AuthorizationUsed log and the transaction's reading. */
function chain({ used = false, log = null, tx = "ok", now = NOW, down = false, cancelled = false } = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      nowS: () => now,
      rpcUrl: () => "rpc",
      rpc: async (_u, method, params) => {
        calls.push(method);
        if (down) throw new Error("rpc down");
        if (method === "eth_call") return used ? "0x" + "0".repeat(63) + "1" : "0x" + "0".repeat(64);
        if (method === "eth_blockNumber") return "0x1000";
        if (method === "eth_getLogs") {
          assert.equal(params[0].topics[2], NONCE);
          if (params[0].topics[0] === AUTHORIZATION_USED_TOPIC) return log ? [{ transactionHash: log }] : [];
          return cancelled ? [{ transactionHash: "0xcancel" }] : [];
        }
        throw new Error(method);
      },
      evmTx: async (h, p) => (assert.equal(p.nonce, NONCE), assert.equal(p.from, FROM), h === TX ? tx : "unverified"),
    },
  };
}
const land = (c) => (p) => evmLanding(p, c.deps);

test("CDP failed but the transfer is on chain (named tx) → the body is delivered as settled", async () => {
  const c = chain({ used: true, log: TX });
  const out = await recoverFailedSettle(failed(pendingReceipt), paidReq(), body(), REQ, { land: land(c), resource: URL_A, claimed: true });
  assert.equal(out.status, 200);
  assert.deepEqual(await out.json(), { resolved: { ticker: "VTRS" } });
  const r = JSON.parse(Buffer.from(out.headers.get("PAYMENT-RESPONSE"), "base64").toString());
  assert.deepEqual(r, { success: true, transaction: TX, network: "eip155:137", payer: FROM });
});

test("CDP failed with no tx (timeout) but the authorization was used → found by its log, delivered", async () => {
  const c = chain({ used: true, log: TX });
  const out = await recoverFailedSettle(failed(timeout), paidReq(), body(), REQ, { land: land(c), resource: URL_A, claimed: true });
  assert.equal(out.status, 200);
  assert.deepEqual(c.calls, ["eth_call", "eth_blockNumber", "eth_getLogs"]);
});

test("CDP failed and nothing moved: expired unused, or cancelled → null (the caller says nothing was charged)", async () => {
  const expired = chain({ used: false, now: NOW + 301 + 60 });
  assert.equal(await recoverFailedSettle(failed(timeout), paidReq(), body(), REQ, { land: land(expired), resource: URL_A, claimed: true }), null);
  const cancelled = chain({ used: true, log: null, cancelled: true });
  assert.equal(await recoverFailedSettle(failed(timeout), paidReq(), body(), REQ, { land: land(cancelled), resource: URL_A, claimed: true }), null);
});

test("not on chain yet but still could be, or the chain is unreadable → 503 payment_checking, never 'nothing was charged'", async () => {
  // Used, but neither its transaction nor a cancellation found (out of range, or not served): not known, never "not charged".
  // Paid on chain but not claimed for this URL: kept for a refetch, not delivered now.
  for (const [c, claimed] of [[chain({ used: false }), true], [chain({ down: true }), true], [chain({ used: true, log: TX, tx: "mismatch" }), true], [chain({ used: true, log: null }), true], [chain({ used: true, log: TX }), false]]) {
    const kept = [];
    const out = await recoverFailedSettle(failed(timeout), paidReq(), body(), REQ, { land: land(c), resource: URL_A, claimed, keep: async (p, bytes) => (kept.push([p, bytes]), p.nonce) });
    assert.equal(out.status, 503);
    const j = await out.json();
    assert.equal(j.error, "payment_checking");
    assert.doesNotMatch(JSON.stringify(j), /[Nn]othing was charged/);
    assert.equal(j.refetch.headers["X-Payment-Refetch"], NONCE);
    assert.equal(kept.length, 1, "the body is kept for the refetch");
    assert.deepEqual(JSON.parse(Buffer.from(kept[0][1]).toString()), { resolved: { ticker: "VTRS" } });
  }
});

test("not a failed settle: a challenge, no payment header, no body built, another network → null, chain not read", async () => {
  let asked = 0;
  const l = async () => ((asked += 1), { status: "paid", tx: TX, payer: FROM });
  const challenge = failed(timeout);
  challenge.headers.set("PAYMENT-REQUIRED", "x");
  assert.equal(await recoverFailedSettle(challenge, paidReq(), body(), REQ, { land: l, resource: URL_A }), null);
  assert.equal(await recoverFailedSettle(failed(timeout), new NextRequest(URL_A), body(), REQ, { land: l, resource: URL_A }), null);
  assert.equal(await recoverFailedSettle(failed(timeout), paidReq(), undefined, REQ, { land: l, resource: URL_A }), null);
  assert.equal(await recoverFailedSettle(failed(timeout), paidReq(), body(), { ...REQ, network: "eip155:8453" }, { land: l, resource: URL_A }), null);
  assert.equal(asked, 0);
});

test("a pending delivery: the payer's signed refetch gets 503 while unknown, the body once landed, 410 if never", async () => {
  const acct = privateKeyToAccount(generatePrivateKey());
  const from = acct.address.toLowerCase();
  const pending = pendingFrom(header(acct.address), REQ);
  assert.equal(pending.from, from);
  const seller = createReceiptSeller({ store: new MemoryStore() });
  let state = { status: "unknown", detail: "not yet" };
  const claims = new MemoryClaims();
  const deps = { seller, storeKind: "upstash", claims, blocklist: new MemoryBlocklist(), verify: async () => ({ status: "ok" }), defer: () => {}, log: () => {}, land: async () => state };
  const route = withReceipts(deps, { paywalled: async () => new Response("{}", { status: 500 }), requirement: REQ, resource: URL_A });
  const rec = pendingRecord({ pending, resource: URL_A, body: new TextEncoder().encode('{"a":1}'), contentType: "application/json", now: new Date() });
  await seller.store.put(rec, seller.retentionS);
  const ask = async (by = acct) => route(new Request(URL_A, { headers: { "X-Payment-Refetch": NONCE, "X-Refetch-Signature": await evmRefetchSig(by, URL_A, NONCE) } }));

  assert.equal((await ask(privateKeyToAccount(generatePrivateKey()))).status, 401, "only the payer");
  const waiting = await ask();
  assert.equal(waiting.status, 503);
  assert.equal((await waiting.json()).error, "payment_checking");

  state = { status: "paid", tx: TX, payer: from };
  const got = await ask();
  assert.equal(got.status, 200);
  assert.deepEqual(await got.json(), { a: 1 });
  assert.ok(got.headers.get("PAYMENT-RESPONSE"), "counted as a payment, not a refetch");
  await seller.store.put(rec, seller.retentionS);
  const twice = await ask();
  assert.equal(twice.status, 200);
  assert.equal(twice.headers.get("PAYMENT-RESPONSE"), null, "a second resolution is a refetch, not a second payment");
  assert.equal((await seller.store.get(NONCE)).pending, undefined, "settled: an ordinary delivery from now on");
  state = { status: "not_paid", detail: "x" };
  assert.equal((await ask()).status, 200, "a settled record is not asked again");

  // The same payment claimed by another URL: not delivered here.
  const elsewhere = withReceipts(deps, { paywalled: async () => new Response("{}", { status: 500 }), requirement: REQ, resource: URL_A + "&x=1" });
  await seller.store.put({ ...rec, resource: URL_A + "&x=1" }, seller.retentionS);
  const u2 = URL_A + "&x=1";
  const other = await elsewhere(new Request(u2, { headers: { "X-Payment-Refetch": NONCE, "X-Refetch-Signature": await evmRefetchSig(acct, u2, NONCE) } }));
  assert.equal(other.status, 409);

  state = { status: "not_paid", detail: "x" };
  await seller.store.put(rec, seller.retentionS);
  const never = await ask();
  assert.equal(never.status, 410);
  assert.match((await never.json()).message, /Nothing was charged/);
});

test("the chain check requires this authorization's nonce (the real 19:04Z receipt)", () => {
  const pad = (a) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
  const N = "0xfa39af5e86324e22f02458ed3e878918577d552da633e231d5699cf16ce372ab";
  const receipt = {
    status: "0x1",
    logs: [
      { address: JPYC.toLowerCase(), topics: [AUTHORIZATION_USED_TOPIC, pad(FROM), N], data: "0x" },
      { address: JPYC.toLowerCase(), topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", pad(FROM), pad(PAY_TO)], data: "0x0a688906bd8b0000" },
    ],
  };
  const want = { payTo: PAY_TO, asset: JPYC, amount: REQ.amount, from: FROM };
  assert.equal(readEvmSettlement(receipt, { ...want, nonce: N }).status, "ok");
  assert.equal(readEvmSettlement(receipt, { ...want, nonce: "0x" + "33".repeat(32) }).status, "mismatch");
});

test("Solana: the buyer's signed transaction is found on chain → paid; not there and its blockhash expired → not_paid", async () => {
  const kit = await import("@solana/kit");
  const { solanaLanding } = await import("../../lib/settle-recovery.ts");
  const buyer = await kit.generateKeyPairSigner();
  const msg = kit.pipe(
    kit.createTransactionMessage({ version: 0 }),
    (m) => kit.setTransactionMessageFeePayer("11111111111111111111111111111111", m),
    (m) => kit.setTransactionMessageLifetimeUsingBlockhash({ blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM", lastValidBlockHeight: 0n }, m),
    (m) => kit.appendTransactionMessageInstruction({ programAddress: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", accounts: [{ address: buyer.address, role: 3 }], data: new Uint8Array([1]) }, m),
  );
  const tx = await kit.partiallySignTransaction([buyer.keyPair], kit.compileTransaction(msg));
  const SREQ = { network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", payTo: "4s8XQC2WzRfgH8Xiep7ybnCW11VKRCMwxQF6jknx3VPf", asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: "5000" };
  const h = b64({ x402Version: 2, accepted: { scheme: "exact", ...SREQ }, payload: { transaction: kit.getBase64EncodedWireTransaction(tx) } });
  const p = pendingFrom(h, SREQ);
  assert.equal(p.kind, "solana");
  assert.equal(p.buyer, buyer.address);
  assert.equal(p.blockhash, "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM");
  const landed = (amount) => ({
    meta: { err: null, preTokenBalances: [{ accountIndex: 1, mint: SREQ.asset, owner: SREQ.payTo, uiTokenAmount: { amount: "0" } }], postTokenBalances: [{ accountIndex: 1, mint: SREQ.asset, owner: SREQ.payTo, uiTokenAmount: { amount } }] },
    transaction: { signatures: ["FEEPAYERSIG", p.buyer_signature], message: { accountKeys: [] } },
  });
  const deps = (onChain, valid) => ({
    nowS: () => NOW, rpcUrl: () => "rpc", evmTx: async () => "unverified",
    rpc: async (_u, method, params) => {
      if (method === "isBlockhashValid") return { value: valid };
      if (method === "getSignaturesForAddress") return [{ signature: "OTHER" }, ...(onChain ? [{ signature: "FEEPAYERSIG" }] : [])];
      if (method === "getTransaction") return params[0] === "OTHER" ? { meta: { err: null }, transaction: { signatures: ["OTHER"] } } : onChain ? landed(onChain) : null;
      throw new Error(method);
    },
  });
  assert.deepEqual(await solanaLanding(p, deps("5000", false)), { status: "paid", tx: "FEEPAYERSIG", payer: buyer.address });
  assert.equal((await solanaLanding(p, deps(null, false))).status, "not_paid");
  assert.equal((await solanaLanding(p, deps(null, true))).status, "unknown", "the blockhash is still valid: it could land");
  assert.equal((await solanaLanding(p, deps("4000", true))).status, "unknown", "ran but does not read as the price: money may have moved");
});

test("refetch signatures: Solana ed25519 and EVM EIP-191, by the payer, within 5 minutes", async () => {
  const kit = await import("@solana/kit");
  const { checkRefetchSignature } = await import("../../lib/refetch-auth.ts");
  const { solanaRefetchSig } = await import("./refetch-sign.mjs");
  const sol = await kit.generateKeyPairSigner();
  const now = Math.floor(Date.now() / 1000);
  const base = { resource: URL_A, paymentId: "SIG", nowS: now };
  assert.equal((await checkRefetchSignature({ ...base, evm: false, payer: sol.address, header: await solanaRefetchSig(sol.keyPair, URL_A, "SIG", now) })).ok, true);
  assert.equal((await checkRefetchSignature({ ...base, evm: false, payer: sol.address, header: await solanaRefetchSig(sol.keyPair, URL_A, "OTHER", now) })).ok, false, "another payment id");
  const acct = privateKeyToAccount(generatePrivateKey());
  assert.equal((await checkRefetchSignature({ ...base, evm: true, payer: acct.address.toLowerCase(), header: await evmRefetchSig(acct, URL_A, "SIG", now - 299) })).ok, true);
  assert.equal((await checkRefetchSignature({ ...base, evm: true, payer: acct.address, header: await evmRefetchSig(acct, URL_A, "SIG", now + 301) })).ok, false, "too far from now");
  assert.equal((await checkRefetchSignature({ ...base, evm: true, payer: acct.address, header: null })).ok, false);
  assert.equal((await checkRefetchSignature({ ...base, evm: true, payer: acct.address, header: "garbage" })).ok, false);
});

test("F1: the same payment header on two URLs at once: the second is refused (409) before verify and settle", async () => {
  const seller = createReceiptSeller({ store: new MemoryStore() });
  const claims = new MemoryClaims();
  const deps = { seller, storeKind: "upstash", claims, blocklist: new MemoryBlocklist(), verify: async () => ({ status: "ok" }), defer: () => {}, log: () => {} };
  let paywalled = 0;
  const seen = [];
  const route = (resource) => withReceipts(deps, { paywalled: async (_r, ctx) => ((paywalled += 1), seen.push(ctx.claimed), new Response("{}", { status: 503 })), requirement: REQ, resource });
  const h = header();
  const URL_B = "https://osd.x402jp.com/api/solana-stocks/AAPLx?view=full";
  const [a, b] = await Promise.all([route(URL_A)(new Request(URL_A, { headers: { "PAYMENT-SIGNATURE": h } })), route(URL_B)(new Request(URL_B, { headers: { "PAYMENT-SIGNATURE": h } }))]);
  assert.deepEqual([a.status, b.status].sort(), [409, 503]);
  assert.equal(paywalled, 1, "only one reaches verify / settle");
  assert.deepEqual(seen, [true]);
  // The same payment again on the same URL (a copy of a settled header): refused too, before verify and settle,
  // so a failed settle there can never be "recovered" from the first request's transaction.
  const again = await route(URL_A)(new Request(URL_A, { headers: { "PAYMENT-SIGNATURE": h } }));
  assert.equal(again.status, 409);
  assert.equal((await again.json()).resource, undefined, "the 409 never names the URL the payment is held for");
  assert.equal(paywalled, 1);
});

test("F2: a pending body is never written over another record (a nonce is the signer's choice)", async () => {
  const seller = createReceiptSeller({ store: new MemoryStore() });
  const victim = { payment_id: NONCE, network: "eip155:137", resource: "https://osd.x402jp.com/api/edinet/company/7203", payer: "0x" + "99".repeat(20), body: "e30=", content_type: "application/json", body_sha256: "x", issued_at: new Date().toISOString() };
  await seller.store.put(victim, seller.retentionS);
  const deps = { seller, storeKind: "upstash", claims: new MemoryClaims(), blocklist: new MemoryBlocklist(), verify: async () => ({ status: "ok" }), defer: () => {}, log: () => {}, land: async () => ({ status: "unknown", detail: "not yet" }) };
  const { pendingRecord } = await import("../../lib/receipts.ts");
  // The route's keep: only where no record is.
  const keep = async (p, bytes) => {
    const rec = pendingRecord({ pending: p, resource: URL_A, body: bytes, contentType: "application/json", now: new Date() });
    if (await deps.seller.store.get(rec.payment_id)) return null;
    await deps.seller.store.put(rec, deps.seller.retentionS);
    return rec.payment_id;
  };
  const out = await recoverFailedSettle(failed(timeout), paidReq(), body(), REQ, { land: deps.land, resource: URL_A, claimed: true, keep });
  assert.equal(out.status, 503);
  assert.equal((await out.json()).refetch, undefined, "nothing kept to refetch");
  assert.equal((await seller.store.get(NONCE)).resource, victim.resource, "the victim's record is intact");
});

test("F4: the chain read stops at its deadline and says not known", async () => {
  const { landing } = await import("../../lib/settle-recovery.ts");
  const p = pendingFrom(header(), REQ);
  const slow = { ...chain().deps, rpc: () => new Promise(() => {}) };
  const t = Date.now();
  const l = await landing(p, slow, 50);
  assert.equal(l.status, "unknown");
  assert.ok(Date.now() - t < 1000);
});
