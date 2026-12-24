/**
 * 2026-12-10: every paid mainnet route sells in JPYC on Polygon (CDP) as well as USDC on Solana (PayAI), at one
 * rate (1 USDC = 150 JPYC), with the same 402 shape as /api/edinet/company — and a JPYC payment gets a Delivery
 * Receipt and the 7-day refetch, as a Solana payment does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

process.env.RECEIPT_SIGNING_KEY ??= randomBytes(32).toString("base64url"); // test-only, throwaway

const { NextRequest } = await import("next/server");
const x = await import("../../lib/x402.ts");
const { createReceiptSeller, MemoryStore } = await import("@x402jp/delivery-receipt-seller");
const { withReceipts, jpycRequirement, payerAddresses } = await import("../../lib/receipts.ts");
const { readEvmSettlement } = await import("../../lib/evm-confirm.ts");
const { MemoryBlocklist } = await import("../../lib/payer-blocklist.ts");
const { EDINET_DESCRIPTIONS, EDINET_DISCOVERY, OSD_DISCOVERY } = await import("../../lib/edinet-discovery.ts");
const { PAID_DESCRIPTION } = await import("../../lib/solana-stocks.ts");
const { validateDiscoveryExtension } = await import("@x402/extensions/bazaar");

const SOLANA_PAY_TO = "4s8XQC2WzRfgH8Xiep7ybnCW11VKRCMwxQF6jknx3VPf";
const JPYC = "0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29";
const POLYGON_PAY_TO = "0xb04c275C85ddb34CdF1A6f48A4A749f969377a6e";

/** The seven routes switched on 2026-12-10, with the request that reaches their paywall and the prices. */
const ROUTES = [
  { mod: "../../app/api/edinet/financials/[code]/route.ts", usdc: "1000", jpyc: "0.15" },
  { mod: "../../app/api/edinet/[code]/route.ts", usdc: "1000", jpyc: "0.15" },
  { mod: "../../app/api/edinet/signals/route.ts", usdc: "10000", jpyc: "1.5" },
  { mod: "../../app/api/solana-stocks/signals/route.ts", usdc: "10000", jpyc: "1.5" },
  { mod: "../../app/api/edinet/filings/route.ts", usdc: "5000", jpyc: "0.75" },
  { mod: "../../app/api/solana-stocks/[ticker]/route.ts", usdc: "5000", jpyc: "0.75" },
  { mod: "../../app/api/neocloud/[ticker]/route.ts", usdc: "1000", jpyc: "0.15" },
  { mod: "../../app/api/neocloud/digest/route.ts", usdc: "1000", jpyc: "0.15" },
];

test("one rate: every JPYC price is its USDC price × 150", () => {
  for (const r of ROUTES) assert.equal(Number(r.jpyc), (Number(r.usdc) / 1e6) * x.JPYC_PER_USDC, r.mod);
  assert.equal(x.EDINET_PRICE_JPYC.company, "0.75");
  assert.equal(x.EDINET_PRICE_JPYC.financials, "0.15");
  assert.equal(x.EDINET_PRICE_JPYC.large_holdings, "0.15");
  assert.equal(x.EDINET_PRICE_JPYC.signals, "1.5");
  assert.equal(x.EDINET_PRICE_JPYC.filings, "0.75");
  assert.equal(x.PER_CALL_PRICE_JPYC, "0.15");
});

test("each of the seven routes builds its two accepts at import (the safety valve passes), Solana first", async () => {
  for (const r of ROUTES) {
    const m = await import(r.mod);
    assert.equal(typeof m.GET, "function", r.mod);
  }
  // The valve itself, at each price pair used above.
  for (const r of ROUTES) {
    const rc = x.buildSolanaOnlyRouteConfig(x.solanaUsdcUnits(r.usdc), "d", "/x");
    const both = { ...rc, accepts: [...rc.accepts, x.jpycLeg(r.jpyc)] };
    x.assertSolanaUsdcAndJpyc(both, r.usdc, r.jpyc);
    assert.equal(both.accepts[0].network, x.SOLANA_NETWORK);
    assert.equal(both.accepts[0].payTo, SOLANA_PAY_TO);
    assert.equal(both.accepts[1].network, "eip155:137");
    assert.equal(both.accepts[1].payTo, POLYGON_PAY_TO);
    assert.equal(both.accepts[1].price.asset, JPYC);
    assert.equal(both.accepts[1].price.amount, x.jpycAtomic(r.jpyc));
  }
  assert.equal(x.jpycAtomic("0.15"), "150000000000000000");
  assert.equal(x.jpycAtomic("1.5"), "1500000000000000000");
});

test("every chain (2026-12-25): Solana USDC, JPYC, then USDC on Base and on Polygon at the Solana amount; the valve holds the order", () => {
  for (const r of ROUTES) {
    const rc = x.buildSolanaOnlyRouteConfig(x.solanaUsdcUnits(r.usdc), "d", "/x");
    const every = { ...rc, accepts: [...rc.accepts, x.jpycLeg(r.jpyc), x.evmUsdcLeg(x.BASE_NETWORK, r.usdc), x.evmUsdcLeg(x.POLYGON_NETWORK, r.usdc)] };
    x.assertEveryChain(every, r.usdc, r.jpyc);
    assert.deepEqual(every.accepts.map((l) => x.legMethod(l)), ["solana-usdc", "polygon-jpyc", "base-usdc", "polygon-usdc"]);
    assert.equal(every.accepts[2].payTo, x.PAY_TO_BASE_USDC);
    assert.equal(every.accepts[3].payTo, POLYGON_PAY_TO);
    // Swapped, wrong amount, or Base first: refused at import.
    assert.throws(() => x.assertEveryChain({ ...every, accepts: [every.accepts[0], every.accepts[1], every.accepts[3], every.accepts[2]] }, r.usdc, r.jpyc));
    assert.throws(() => x.assertEveryChain({ ...every, accepts: [...every.accepts.slice(0, 3), x.evmUsdcLeg(x.POLYGON_NETWORK, "1")] }, r.usdc, r.jpyc));
    assert.throws(() => x.assertEveryChain({ ...every, accepts: [every.accepts[2], ...every.accepts.slice(0, 2), every.accepts[3]] }, r.usdc, r.jpyc));
  }
});

test("descriptions name both prices and fit CDP's 500 characters; discovery declarations are valid", () => {
  for (const [k, d] of Object.entries(EDINET_DESCRIPTIONS)) {
    assert.ok(d.length <= 500, `${k}: ${d.length}`);
    assert.match(d, /USDC on Solana\/Base\/Polygon or [\d.]+ JPYC\./, k);
  }
  assert.ok(PAID_DESCRIPTION.length <= 500);
  assert.match(PAID_DESCRIPTION, /0\.005 USDC on Solana\/Base\/Polygon or 0\.75 JPYC/);
  for (const [k, make] of Object.entries({ ...EDINET_DISCOVERY, ...OSD_DISCOVERY })) {
    const v = validateDiscoveryExtension(make().bazaar);
    assert.equal(v.valid, true, `${k}: ${JSON.stringify(v.errors)}`);
  }
  assert.equal(OSD_DISCOVERY.solana_stocks().bazaar.routeTemplate, "/api/solana-stocks/:ticker");
  assert.equal(OSD_DISCOVERY.neocloud_company().bazaar.routeTemplate, "/api/neocloud/:ticker");
});

// ── Delivery Receipts on a JPYC payment ─────────────────────────────────────

const REQ = jpycRequirement(x.jpycLeg("0.15"));
const URL_A = "https://osd.x402jp.com/api/neocloud/CRWV?view=full";
const URL_B = "https://osd.x402jp.com/api/neocloud/IREN?view=full";
const TXH = `0x${"ab".repeat(32)}`;

async function jpycHeader(account, nonce = `0x${"12".repeat(32)}`) {
  const authorization = { from: account.address, to: POLYGON_PAY_TO, value: REQ.amount, validAfter: "0", validBefore: "9999999999", nonce };
  const signature = await account.signTypedData({
    domain: { name: "JPY Coin", version: "1", chainId: 137, verifyingContract: JPYC },
    types: { TransferWithAuthorization: [
      { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
    ] },
    primaryType: "TransferWithAuthorization",
    message: { ...authorization, value: BigInt(authorization.value), validAfter: 0n, validBefore: 9999999999n },
  });
  const accepted = { scheme: "exact", network: "eip155:137", asset: JPYC, payTo: POLYGON_PAY_TO, amount: REQ.amount, maxTimeoutSeconds: 300, extra: { name: "JPY Coin", version: "1", assetTransferMethod: "eip3009" } };
  return Buffer.from(JSON.stringify({ x402Version: 2, accepted, payload: { signature, authorization } })).toString("base64");
}

const settled = (status, body) => async () =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "PAYMENT-RESPONSE": Buffer.from(JSON.stringify({ success: true, transaction: TXH, network: "eip155:137" })).toString("base64") },
  });

function setup(chain = { status: "ok", detail: "paid", payer: null, received: REQ.amount }) {
  const seller = createReceiptSeller({ store: new MemoryStore() });
  const deferred = [];
  const blocklist = new MemoryBlocklist();
  const verified = [];
  const deps = { seller, storeKind: "upstash", verify: async (tx, r) => (verified.push([tx, r.network]), chain), defer: (w) => deferred.push(w), blocklist, log: () => {} };
  const route = (resource, paywalled) => withReceipts(deps, { paywalled, requirement: REQ, resource });
  const afterResponse = async () => { while (deferred.length) await deferred.shift()(); };
  return { seller, route, blocklist, verified, afterResponse };
}

test("the JPYC requirement: Polygon, JPYC, the EIP-712 domain; nothing else qualifies", () => {
  assert.deepEqual(REQ, { network: "eip155:137", payTo: POLYGON_PAY_TO, asset: JPYC, amount: "150000000000000000", extra: { name: "JPY Coin", version: "1" } });
  assert.equal(jpycRequirement(undefined), null);
  assert.equal(jpycRequirement({ ...x.jpycLeg("0.15"), network: "eip155:8453" }), null);
});

test("a settled JPYC payment is recorded under its EIP-3009 nonce with a receipt; the chain check reads Polygon", async () => {
  const { seller, route, verified, afterResponse } = setup();
  const acct = privateKeyToAccount(generatePrivateKey());
  const res = await route(URL_A, settled(200, { company: "CRWV" }))(new Request(URL_A, { headers: { "PAYMENT-SIGNATURE": await jpycHeader(acct) } }));
  assert.equal(res.status, 200);
  assert.ok(res.headers.get("X-Delivery-Receipt"));
  const rec = await seller.store.get(`0x${"12".repeat(32)}`);
  assert.ok(rec);
  assert.equal(rec.resource, URL_A);
  assert.equal(rec.payer, acct.address.toLowerCase());
  await afterResponse();
  assert.deepEqual(verified, [[TXH, "eip155:137"]]);
});

test("refetch on JPYC: same URL and same signer only; never through the paywall", async () => {
  const { route } = setup();
  const acct = privateKeyToAccount(generatePrivateKey());
  const header = await jpycHeader(acct);
  const nonce = `0x${"12".repeat(32)}`;
  await route(URL_A, settled(200, { company: "CRWV" }))(new Request(URL_A, { headers: { "PAYMENT-SIGNATURE": header } }));
  let paywalled = 0;
  const never = async () => ((paywalled += 1), new Response("{}", { status: 500 }));
  const { evmRefetchSig } = await import("./refetch-sign.mjs");
  const signed = async (url, by = acct) => new Request(url, { headers: { "X-Payment-Refetch": nonce, "X-Refetch-Signature": await evmRefetchSig(by, url, nonce) } });
  const ok = await route(URL_A, never)(await signed(URL_A));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { company: "CRWV" });
  const other = await route(URL_B, never)(await signed(URL_B));
  assert.equal(other.status, 404, "not on another URL");
  const st = await route(URL_A, never)(await signed(URL_A, privateKeyToAccount(generatePrivateKey())));
  assert.equal(st.status, 401, "not signed by another wallet");
  // The authorization itself is public on chain once settled: re-sending it no longer refetches.
  const bare = await route(URL_A, never)(new Request(URL_A, { headers: { "PAYMENT-SIGNATURE": header, "X-Payment-Refetch": nonce } }));
  assert.equal(bare.status, 401, "the payment header alone is refused");
  assert.equal(paywalled, 0);
});

test("a JPYC payment that did not match blocks its payer (lowercase), never payTo", async () => {
  const { route, blocklist, afterResponse } = setup({ status: "mismatch", detail: "payTo received 0", payer: null, received: "0" });
  const acct = privateKeyToAccount(generatePrivateKey());
  const header = await jpycHeader(acct);
  await route(URL_A, settled(200, {}))(new Request(URL_A, { headers: { "PAYMENT-SIGNATURE": header } }));
  await afterResponse();
  assert.equal(await blocklist.has(acct.address.toLowerCase()), true);
  assert.equal(await blocklist.has(POLYGON_PAY_TO.toLowerCase()), false);
  const again = await route(URL_A, settled(200, {}))(new Request(URL_A, { headers: { "PAYMENT-SIGNATURE": await jpycHeader(acct, `0x${"34".repeat(32)}`) } }));
  assert.equal(again.status, 402);
  assert.deepEqual(payerAddresses(header, "eip155:137"), [acct.address.toLowerCase()]);
});

test("the Polygon chain check: exact JPYC into payTo is ok; short is a mismatch; a reverted tx failed; none yet is unverified", () => {
  const want = { payTo: POLYGON_PAY_TO, asset: JPYC, amount: "750000000000000000" };
  const pad = (a) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`;
  const transfer = (value) => ({ address: JPYC.toLowerCase(), topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", pad("0xc67d94504696960ba0f2e7c3fee703950734c00a"), pad(POLYGON_PAY_TO)], data: `0x${BigInt(value).toString(16)}` });
  // The 2026-12-08 company/7203 payment (tx 0xe76c691a…): 0.75 JPYC from 0xc67d… to 0xb04c….
  const ok = readEvmSettlement({ status: "0x1", logs: [transfer("750000000000000000")] }, want);
  assert.equal(ok.status, "ok");
  assert.equal(ok.payer, "0xc67d94504696960ba0f2e7c3fee703950734c00a");
  assert.equal(readEvmSettlement({ status: "0x1", logs: [transfer("1")] }, want).status, "mismatch");
  assert.equal(readEvmSettlement({ status: "0x0", logs: [] }, want).status, "failed");
  assert.equal(readEvmSettlement(null, want).status, "unverified");
  // Tied to the signed payer: someone else's transfer into payTo does not count for this payment.
  const from = "0xc67d94504696960ba0f2e7c3fee703950734c00a";
  assert.equal(readEvmSettlement({ status: "0x1", logs: [transfer("750000000000000000")] }, { ...want, from: from.toUpperCase().replace("0X", "0x") }).status, "ok");
  assert.equal(readEvmSettlement({ status: "0x1", logs: [transfer("750000000000000000")] }, { ...want, from: "0x1111111111111111111111111111111111111111" }).status, "mismatch");
});
