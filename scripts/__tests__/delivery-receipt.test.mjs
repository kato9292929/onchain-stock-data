/**
 * Delivery Receipt on the paid mainnet routes (lib/receipts.ts, lib/x402-route.ts).
 *
 * A refetch (original payment header + X-Payment-Refetch) is served from the stored
 * delivery without reaching withX402 — no verify, no settle — and its receipt verifies.
 * The first delivery is recorded here directly (as the route does right after settle),
 * with a payment tx signed on the spot by a throwaway key and never sent.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendTransactionMessageInstruction, compileTransaction, createTransactionMessage, generateKeyPairSigner,
  getBase64EncodedWireTransaction, partiallySignTransaction, pipe, setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";

process.env.RECEIPT_SIGNING_KEY = randomBytes(32).toString("base64url"); // test-only, throwaway
process.env.RECEIPT_STORE = "file";
process.env.RECEIPT_STORE_DIR = mkdtempSync(join(tmpdir(), "osd-receipts-"));

const { NextRequest } = await import("next/server");
const { withX402AndInternal } = await import("../../lib/x402-route.ts");
const { buildSolanaOnlyRouteConfig, solanaUsdcUnits, x402Server, SOLANA_NETWORK } = await import("../../lib/x402.ts");
const { moneyToAtomic, receiptSeller, solanaRequirement } = await import("../../lib/receipts.ts");
const { verifyReceipt } = await import("@x402jp/delivery-receipt-verify");

const TX = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";

async function paymentHeader(rc, signer) {
  const payer = signer ?? (await generateKeyPairSigner());
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer("11111111111111111111111111111111", m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 0n }, m),
    (m) => appendTransactionMessageInstruction(
      { programAddress: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", accounts: [{ address: payer.address, role: 3 }], data: new Uint8Array([1]) }, m),
  );
  const tx = await partiallySignTransaction([payer.keyPair], compileTransaction(msg));
  const accept = { scheme: "exact", network: SOLANA_NETWORK, payTo: rc.accepts[0].payTo, amount: "10000", asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" };
  return Buffer.from(JSON.stringify({ x402Version: 2, accepted: accept, payload: { transaction: getBase64EncodedWireTransaction(tx) } })).toString("base64");
}

test("requirements: Solana-only USDC routes get receipts; '$0.01' and unit prices both convert", () => {
  assert.equal(moneyToAtomic("$0.01"), "10000");
  assert.equal(moneyToAtomic("$0.001"), "1000");
  const rc = buildSolanaOnlyRouteConfig("$0.01", "d", "/api/alpha/portfolio/current");
  assert.deepEqual(solanaRequirement(rc), { network: SOLANA_NETWORK, payTo: rc.accepts[0].payTo, asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: "10000" });
  assert.equal(solanaRequirement(buildSolanaOnlyRouteConfig(solanaUsdcUnits("1000"), "d", "/api/edinet/:code")).amount, "1000");
  assert.equal(solanaRequirement({ accepts: [] }), null);
});

test("a refetch is served from the stored delivery without verify/settle, with a receipt that verifies", async () => {
  const rc = buildSolanaOnlyRouteConfig("$0.01", "d", "/api/alpha/portfolio/current");
  let handlerCalls = 0;
  // The chain check is stubbed: this test is about the record, not the RPC.
  const buyer = await generateKeyPairSigner();
  // A record made before 2026-12-25 has no payer_address: the paying wallet is read on chain (stubbed here).
  const asked = [];
  const deps = () => ({
    seller: receiptSeller(), storeKind: "file",
    verify: async () => ({ status: "ok", detail: "", payer: null, received: null }),
    defer: () => {}, blocklist: { has: async () => false, add: async () => {} },
    solanaPayerAddress: async (rec) => (asked.push(rec.payment_id), buyer.address),
  });
  const route = withX402AndInternal(async () => {
    handlerCalls++;
    return Response.json({ fresh: true });
  }, rc, x402Server, { receiptDeps: deps });
  const url = "https://osd.x402jp.com/api/alpha/portfolio/current";
  const header = await paymentHeader(rc, buyer);
  const { solanaRefetchSig } = await import("./refetch-sign.mjs");
  const body = new TextEncoder().encode(JSON.stringify({ current: ["AAPL"] }));
  const seller = receiptSeller();
  const first = await seller.recordFirstDelivery({
    requirement: solanaRequirement(rc), resource: url, paymentHeader: header,
    settle: { success: true, transaction: TX, network: SOLANA_NETWORK }, body, contentType: "application/json",
  });
  assert.ok(first, "first delivery recorded");

  const settleBefore = x402Server.settlePayment;
  let settled = 0;
  x402Server.settlePayment = async (...a) => { settled++; return settleBefore.apply(x402Server, a); };
  try {
    const res = await route(new NextRequest(url, { headers: { "X-Payment-Refetch": TX, "X-Refetch-Signature": await solanaRefetchSig(buyer.keyPair, url, TX) } }));
    assert.equal(res.status, 200);
    const got = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual(Buffer.from(got), Buffer.from(body), "the stored body, not a fresh one");
    assert.equal(handlerCalls, 0);
    assert.equal(settled, 0, "no settlement on a refetch");
    const v = verifyReceipt({ header: res.headers.get("X-Delivery-Receipt"), body: got, wellKnown: seller.wellKnown(), expect: { payment_id: TX, resource: url } });
    assert.equal(v.ok, true);
    assert.equal(v.receipt.delivery, "refetch");
    assert.match(res.headers.get("Access-Control-Expose-Headers"), /X-Delivery-Receipt/);

    assert.deepEqual(asked, [TX], "the old record's payer was read on chain");
    const stranger = await generateKeyPairSigner();
    const bad = await route(new NextRequest(url, { headers: { "X-Payment-Refetch": TX, "X-Refetch-Signature": await solanaRefetchSig(stranger.keyPair, url, TX) } }));
    assert.equal(bad.status, 401, "another wallet cannot refetch");
    const bare = await route(new NextRequest(url, { headers: { "PAYMENT-SIGNATURE": header, "X-Payment-Refetch": TX } }));
    assert.equal(bare.status, 401, "the payment header alone (public on chain) cannot refetch");
  } finally {
    x402Server.settlePayment = settleBefore;
  }
});

test("without RECEIPT_SIGNING_KEY the server does not start", async () => {
  const keep = process.env.RECEIPT_SIGNING_KEY;
  try {
    process.env.RECEIPT_SIGNING_KEY = "";
    const { createReceiptSeller, FileStore } = await import("@x402jp/delivery-receipt-seller");
    assert.throws(() => createReceiptSeller({ store: new FileStore(process.env.RECEIPT_STORE_DIR) }), /RECEIPT_SIGNING_KEY/);
  } finally {
    process.env.RECEIPT_SIGNING_KEY = keep;
  }
});

test("a blocked payer is refused, but our own payTo address never is (a self-payment once blocked it)", async () => {
  const self = await generateKeyPairSigner();
  const base = buildSolanaOnlyRouteConfig("$0.01", "d", "/api/edinet/signals");
  const rc = { ...base, accepts: base.accepts.map((a) => ({ ...a, payTo: self.address })) };
  const added = [];
  const deps = () => ({
    seller: receiptSeller(), storeKind: "none",
    verify: async () => ({ status: "mismatch", detail: "payTo received 0", payer: self.address, received: "0" }),
    defer: (fn) => fn(), blocklist: { has: async () => true, add: async (a) => { added.push(a); } },
  });
  const route = withX402AndInternal(async () => Response.json({ ok: true }), rc, x402Server, { receiptDeps: deps });
  const url = "https://osd.x402jp.com/api/edinet/signals";
  const other = await route(new NextRequest(url, { headers: { "PAYMENT-SIGNATURE": await paymentHeader(rc) } }));
  assert.equal(other.status, 402);
  assert.equal((await other.json()).error, "payer_blocked", "another blocked wallet is still refused");
  const mine = await route(new NextRequest(url, { headers: { "PAYMENT-SIGNATURE": await paymentHeader(rc, self) } }));
  assert.notEqual((await mine.clone().json().catch(() => ({}))).error, "payer_blocked", "payTo itself is not refused");
  assert.ok(!added.includes(self.address), "payTo is never added to the blocklist");
});
