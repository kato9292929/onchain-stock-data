/**
 * L402 (Lightning) on the EDINET402 routes (lib/l402.ts, lib/bolt11.ts, serveL402 in lib/x402-route.ts).
 * The Lightning address (LNURL-pay) is mocked; invoices are real BOLT 11, signed here with a test key.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { bech32 } from "@scure/base";
import { secp256k1 } from "@noble/curves/secp256k1";

import { x402ResourceServer } from "@x402/core/server";
import { registerExactSvmScheme } from "@x402/svm/exact/server";

const { decodeBolt11 } = await import("../../lib/bolt11.ts");
const { parseL402Authorization, mintMacaroon, verifyCredential, fetchInvoice, InvoiceUnavailable, lnurlpUrl } = await import("../../lib/l402.ts");
const { withX402AndInternal, challengeLimiter } = await import("../../lib/x402-route.ts");
const { MemoryL402Store } = await import("../../lib/l402-store.ts");
const { l402Secret } = await import("../../lib/l402.ts");
const { buildSolanaOnlyRouteConfig, solanaUsdcUnits } = await import("../../lib/x402.ts");
const { NextRequest, NextResponse } = await import("next/server");

const sha256hex = (b) => createHash("sha256").update(b).digest("hex");

// ── a BOLT 11 writer for the tests ──────────────────────────────────────────
const NODE_KEY = secp256k1.utils.randomPrivateKey();
const NODE_PUB = Buffer.from(secp256k1.getPublicKey(NODE_KEY, true)).toString("hex");

function intWords(n, len) {
  const w = [];
  for (let i = len - 1; i >= 0; i--) w.push(Math.floor(n / 32 ** i) % 32);
  return w;
}
const bytesWords = (b) => bech32.toWords(b);
function fieldWords(type, words) {
  return [type, Math.floor(words.length / 32), words.length % 32, ...words];
}
function wordsToPaddedBytes(words) {
  let acc = 0n, bits = 0n;
  const out = [];
  for (const w of words) {
    acc = (acc << 5n) | BigInt(w);
    bits += 5n;
    while (bits >= 8n) {
      bits -= 8n;
      out.push(Number((acc >> bits) & 0xffn));
    }
  }
  if (bits > 0n) out.push(Number((acc << (8n - bits)) & 0xffn));
  return Buffer.from(out);
}
function makeInvoice({ sats, paymentHash, descriptionHash, timestamp, expiry = 600, network = "bc" }) {
  const msat = BigInt(sats) * 1000n;
  // amount in nano-BTC (1 n = 100 msat)
  const prefix = `ln${network}${msat / 100n}n`;
  const words = [
    ...intWords(timestamp, 7),
    ...fieldWords(1, bytesWords(Buffer.from(paymentHash, "hex"))),
    ...(descriptionHash ? fieldWords(23, bytesWords(Buffer.from(descriptionHash, "hex"))) : []),
    ...fieldWords(6, intWords(expiry, 2)),
  ];
  const msg = createHash("sha256").update(Buffer.concat([Buffer.from(prefix), wordsToPaddedBytes(words)])).digest();
  const sig = secp256k1.sign(msg, NODE_KEY);
  const sigBytes = Buffer.concat([Buffer.from(sig.toCompactRawBytes()), Buffer.from([sig.recovery])]);
  return bech32.encode(prefix, [...words, ...bytesWords(sigBytes)], false);
}

// ── BOLT 11 reader ──────────────────────────────────────────────────────────
test("bolt11: the BOLT 11 spec vectors decode (amount, hash, expiry, payee recovered from the signature)", () => {
  const a = decodeBolt11(
    "lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh",
  );
  assert.equal(a.amountMsat, 250_000_000n);
  assert.equal(a.paymentHash, "0001020304050607080900010203040506070809000102030405060708090102");
  assert.equal(a.expirySeconds, 60);
  assert.equal(a.description, "1 cup coffee");
  assert.equal(a.payee, "03e7156ae33b0a208d0744199163177e909e80176e55d97a2f221ede0f934dd9ad");
  const b = decodeBolt11(
    "lnbc20m1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqhp58yjmdan79s6qqdhdzgynm4zwqd5d7xmw5fk98klysy043l2ahrqs9qrsgq7ea976txfraylvgzuxs8kgcw23ezlrszfnh8r6qtfpr6cxga50aj6txm9rxrydzd06dfeawfk6swupvz4erwnyutnjq7x39ymw6j38gp7ynn44",
  );
  assert.equal(b.amountMsat, 2_000_000_000n);
  assert.equal(b.descriptionHash, "3925b6f67e2c340036ed12093dd44e0368df1b6ea26c53dbe4811f58fd5db8c1");
  assert.equal(b.expirySeconds, 3600);
});

test("bolt11: the test writer round-trips", () => {
  const h = randomBytes(32).toString("hex");
  const inv = decodeBolt11(makeInvoice({ sats: 21, paymentHash: h, timestamp: 1_800_000_000 }));
  assert.equal(inv.amountMsat, 21_000n);
  assert.equal(inv.paymentHash, h);
  assert.equal(inv.payee, NODE_PUB);
  assert.equal(inv.expirySeconds, 600);
});

// ── Authorization header ────────────────────────────────────────────────────
test("Authorization: L402/LSAT alone asks for the challenge; other schemes are left to x402", () => {
  assert.deepEqual(parseL402Authorization(null), { kind: "none" });
  assert.deepEqual(parseL402Authorization("Bearer abc"), { kind: "none" });
  assert.deepEqual(parseL402Authorization("L402"), { kind: "challenge" });
  assert.deepEqual(parseL402Authorization("LSAT"), { kind: "challenge" });
  assert.deepEqual(parseL402Authorization("l402  "), { kind: "challenge" });
  const pre = "ab".repeat(32);
  assert.deepEqual(parseL402Authorization(`L402 AgJ=:${pre}`), { kind: "credential", macaroon: "AgJ=", preimage: pre });
  assert.deepEqual(parseL402Authorization(`LSAT AgJ=:${pre.toUpperCase()}`), { kind: "credential", macaroon: "AgJ=", preimage: pre });
  assert.equal(parseL402Authorization("L402 AgJ=:abcd").kind, "malformed");
  assert.equal(parseL402Authorization(`L402 a,b:${pre}`).kind, "malformed");
  assert.equal(parseL402Authorization(`L402 AgJ=${"\u0001"}:${pre}`).kind, "malformed");
});

// ── macaroon ────────────────────────────────────────────────────────────────
const SECRET = randomBytes(32);
const NOW = 1_800_000_000;

function paid(path = "/api/edinet/company/7203") {
  const preimage = randomBytes(32).toString("hex");
  const paymentHash = sha256hex(Buffer.from(preimage, "hex"));
  const macaroon = mintMacaroon({ secret: SECRET, paymentHash, path, validUntil: NOW + 7 * 86400 });
  return { preimage, paymentHash, macaroon, path };
}

test("macaroon: version-0 identifier (uint16 0 ‖ payment hash ‖ token id), V2 binary, caveats bound to path and expiry", () => {
  const p = paid();
  const b = Buffer.from(p.macaroon, "base64");
  assert.equal(b[0], 2, "V2");
  assert.equal(b[1], 2, "identifier field");
  assert.equal(b[2], 66, "66-byte identifier");
  assert.equal(b.readUInt16BE(3), 0, "version 0");
  assert.equal(b.subarray(5, 37).toString("hex"), p.paymentHash);
  const text = b.toString("latin1");
  assert.match(text, /services=edinet402:0/);
  assert.match(text, /edinet402_path=\/api\/edinet\/company\/7203/);
  assert.match(text, /edinet402_valid_until=\d+/);
  assert.doesNotMatch(text, new RegExp(SECRET.toString("hex")), "the secret is never in the macaroon");
});

test("macaroon: the right preimage on the right path within 7 days is accepted", () => {
  const p = paid();
  const v = verifyCredential({ secret: SECRET, macaroon: p.macaroon, preimage: p.preimage, path: p.path, now: NOW + 6 * 86400 });
  assert.equal(v.ok, true);
  assert.equal(v.paymentHash, p.paymentHash);
});

test("macaroon: a fake preimage, another path, an expired one, a forged caveat or another secret are all rejected", () => {
  const p = paid();
  const base = { secret: SECRET, macaroon: p.macaroon, preimage: p.preimage, path: p.path, now: NOW };
  assert.match(verifyCredential({ ...base, preimage: randomBytes(32).toString("hex") }).reason, /preimage/);
  assert.match(verifyCredential({ ...base, path: "/api/edinet/company/6758" }).reason, /different path/);
  assert.match(verifyCredential({ ...base, now: NOW + 7 * 86400 }).reason, /expired/);
  assert.match(verifyCredential({ ...base, secret: randomBytes(32) }).reason, /signature/);
  const forged = Buffer.from(p.macaroon, "base64").toString("latin1").replace("company/7203", "company/6758");
  assert.match(verifyCredential({ ...base, macaroon: Buffer.from(forged, "latin1").toString("base64"), path: "/api/edinet/company/6758" }).reason, /signature/);
  assert.match(verifyCredential({ ...base, macaroon: "AAAA" }).reason, /macaroon/);
});

// ── LNURL-pay ───────────────────────────────────────────────────────────────
const ADDRESS = "osd@walletofsatoshi.com";
const METADATA = JSON.stringify([["text/plain", "Pay to osd"]]);

function lnurl({ sats, asked, meta = METADATA, descHash, expiry = 600, network = "bc", error, payError } = {}) {
  const calls = [];
  const paymentHash = randomBytes(32).toString("hex");
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const u = new URL(String(url));
    if (u.pathname === "/.well-known/lnurlp/osd") {
      if (payError) return Response.json({ status: "ERROR", reason: payError });
      return Response.json({ tag: "payRequest", callback: "https://walletofsatoshi.com/lnurlp/osd/callback", minSendable: 1000, maxSendable: 100_000_000, metadata: meta });
    }
    if (error) return Response.json({ status: "ERROR", reason: error });
    const msat = Number(u.searchParams.get("amount"));
    const pr = makeInvoice({
      sats: sats ?? msat / 1000,
      paymentHash,
      descriptionHash: descHash ?? sha256hex(Buffer.from(METADATA)),
      timestamp: NOW,
      expiry,
      network,
    });
    return Response.json({ pr, routes: [] });
  };
  return { fetchImpl, calls, paymentHash };
}

test("LNURL-pay: name@domain → https://domain/.well-known/lnurlp/name, then the callback with amount in msat", async () => {
  assert.equal(lnurlpUrl("Osd@WalletOfSatoshi.com"), "https://walletofsatoshi.com/.well-known/lnurlp/osd");
  const m = lnurl();
  const inv = await fetchInvoice(ADDRESS, 21, { fetchImpl: m.fetchImpl, now: NOW });
  assert.equal(m.calls.length, 2);
  assert.equal(new URL(m.calls[1]).searchParams.get("amount"), "21000");
  assert.equal(inv.decoded.amountMsat, 21000n);
  assert.equal(inv.decoded.paymentHash, m.paymentHash);
  assert.equal(inv.decoded.payee, NODE_PUB);
});

test("LNURL-pay: a wrong amount, a mismatched description hash, a near-expired or testnet invoice, or an LNURL error → no invoice", async () => {
  const run = (o) => fetchInvoice(ADDRESS, 21, { fetchImpl: lnurl(o).fetchImpl, now: NOW });
  await assert.rejects(run({ sats: 22 }), InvoiceUnavailable);
  await assert.rejects(run({ descHash: "00".repeat(32) }), InvoiceUnavailable);
  await assert.rejects(run({ expiry: 60 }), InvoiceUnavailable);
  await assert.rejects(run({ network: "tb" }), InvoiceUnavailable);
  await assert.rejects(run({ error: "boom" }), InvoiceUnavailable);
  await assert.rejects(run({ payError: "no such user" }), InvoiceUnavailable);
});

// ── the route ───────────────────────────────────────────────────────────────
const SOLANA = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
async function solanaServer() {
  const server = new x402ResourceServer([
    {
      getSupported: async () => ({ kinds: [{ x402Version: 2, network: SOLANA, scheme: "exact", extra: { feePayer: "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww" } }], extensions: [] }),
      verify: async () => ({ isValid: false, invalidReason: "test" }),
      settle: async () => ({ success: false }),
    },
  ]);
  registerExactSvmScheme(server);
  await server.initialize();
  return server;
}

async function route({ status = 200, price = 21, configured = true, invoiceFails = false, now = NOW, store = new MemoryL402Store(), allowChallenge = () => true } = {}) {
  const server = await solanaServer();
  const m = lnurl();
  let invoices = 0;
  let handled = 0;
  const handler = async () => {
    handled += 1;
    return status === 200 ? NextResponse.json({ code: "7203", data: "the filings", run: handled }) : NextResponse.json({ error: "no_data" }, { status });
  };
  const rc = buildSolanaOnlyRouteConfig(solanaUsdcUnits("5000"), "test", "/api/edinet/company/7203");
  const r = withX402AndInternal(handler, rc, server, {
    l402: "company",
    l402Deps: {
      config: () => (configured ? { address: ADDRESS, secret: SECRET } : null),
      priceSats: () => price,
      fetchInvoice: async (addr, sats) => {
        invoices += 1;
        if (invoiceFails) throw new InvoiceUnavailable("down");
        return fetchInvoice(addr, sats, { fetchImpl: m.fetchImpl, now });
      },
      now: () => now,
      log: () => {},
      store: () => store,
      allowChallenge,
    },
  });
  return { r, counts: () => ({ invoices, handled }) };
}
const req = (path, auth) => new NextRequest(`https://osd.x402jp.com${path}`, auth ? { headers: { Authorization: auth } } : {});
const P = "/api/edinet/company/7203";

test("route: no Authorization header → the x402 402 only, and no Lightning invoice is created", async () => {
  const { r, counts } = await route();
  const res = await r(req(P));
  assert.equal(res.status, 402);
  assert.ok(res.headers.get("payment-required"), "the x402 challenge");
  assert.equal(res.headers.get("www-authenticate"), null);
  assert.equal(counts().invoices, 0);
});

test("route: Authorization: L402 (or LSAT) → 402 with LSAT then L402 challenges carrying the macaroon and the invoice", async () => {
  for (const scheme of ["L402", "LSAT"]) {
    const { r, counts } = await route();
    const res = await r(req(P, scheme));
    assert.equal(res.status, 402);
    const www = res.headers.get("www-authenticate");
    assert.match(www, /^LSAT macaroon="[^"]+", invoice="lnbc[^"]+", L402 macaroon="[^"]+", invoice="lnbc[^"]+"$/);
    const body = await res.json();
    assert.equal(body.l402.amount_sats, 21);
    assert.equal(decodeBolt11(body.l402.invoice).paymentHash, body.l402.payment_hash);
    assert.equal(body.l402.path, P);
    assert.equal(res.headers.get("access-control-expose-headers").includes("WWW-Authenticate"), true);
    assert.equal(counts().invoices, 1);
  }
});

test("route: a resource we would not deliver (404) is answered free — no invoice, even when asked over L402", async () => {
  const { r, counts } = await route({ status: 404 });
  const res = await r(req(P, "L402"));
  assert.equal(res.status, 404);
  assert.equal(counts().invoices, 0);
});

test("route: paid credential → 200; the same credential on the same path again → 200; another path, a fake preimage, expired → 401", async () => {
  const { r } = await route();
  const ch = await (await r(req(P, "L402"))).json();
  // The buyer pays: here the preimage behind the invoice's hash is not known, so mint our own pair the way
  // the server does and present it (the server checks only HMAC + sha256(preimage) + caveats).
  const p = paid(P);
  const ok = await r(req(P, `L402 ${p.macaroon}:${p.preimage}`));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).data, "the filings");
  assert.equal(ok.headers.get("cache-control"), "no-store, private");
  const again = await r(req(P, `LSAT ${p.macaroon}:${p.preimage}`));
  assert.equal(again.status, 200, "refetch within 7 days is free");

  assert.equal((await r(req("/api/edinet/company/6758", `L402 ${p.macaroon}:${p.preimage}`))).status, 401, "another path");
  assert.equal((await r(req(P, `L402 ${ch.l402.macaroon}:${randomBytes(32).toString("hex")}`))).status, 401, "fake preimage");
  assert.equal((await r(req(P, `L402 ${p.macaroon}:not-hex`))).status, 401, "malformed → 401, not 402");

  const later = await route({ now: NOW + 8 * 86400, store: new MemoryL402Store() });
  assert.equal((await later.r(req(P, `L402 ${p.macaroon}:${p.preimage}`))).status, 401, "expired");
});

test("route: no invoice to be had → 503 with Retry-After, not a free 200", async () => {
  const { r } = await route({ invoiceFails: true });
  const res = await r(req(P, "L402"));
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "60");
});

test("route: with no sats price, or L402 not configured, an L402 header changes nothing (x402 402)", async () => {
  for (const o of [{ price: null }, { configured: false }]) {
    const { r, counts } = await route(o);
    const res = await r(req(P, "L402"));
    assert.equal(res.status, 402);
    assert.ok(res.headers.get("payment-required"));
    assert.equal(res.headers.get("www-authenticate"), null);
    assert.equal(counts().invoices, 0);
  }
});

test("route: a refetch replays the body first delivered for that payment, not what the URL answers now", async () => {
  const store = new MemoryL402Store();
  const { r, counts } = await route({ store });
  const p = paid(P);
  const first = await (await r(req(P, `L402 ${p.macaroon}:${p.preimage}`))).json();
  const before = counts().handled;
  const again = await (await r(req(P, `L402 ${p.macaroon}:${p.preimage}`))).json();
  assert.deepEqual(again, first);
  assert.equal(counts().handled, before, "the handler is not run again");
});

test("route: with nowhere to keep deliveries, L402 is not offered (x402 402, no invoice)", async () => {
  const { r, counts } = await route({ store: null });
  const res = await r(req(P, "L402"));
  assert.equal(res.status, 402);
  assert.equal(res.headers.get("www-authenticate"), null);
  assert.equal(counts().invoices, 0);
});

test("route: challenges are limited per client IP → 429, no invoice", async () => {
  const lim = challengeLimiter(2, 600);
  const { r, counts } = await route({ allowChallenge: lim });
  const ask = () => r(new NextRequest(`https://osd.x402jp.com${P}`, { headers: { Authorization: "L402", "x-real-ip": "203.0.113.9" } }));
  assert.equal((await ask()).status, 402);
  assert.equal((await ask()).status, 402);
  const third = await ask();
  assert.equal(third.status, 429);
  assert.equal(counts().invoices, 2);
  assert.equal(lim("198.51.100.1", NOW), true, "another IP is not affected");
});

test("limiter: IPv6 counted per /64; a total cap holds whatever the addresses", () => {
  const lim = challengeLimiter(2, 600, 5);
  assert.equal(lim("2001:db8:1:2::1", NOW), true);
  assert.equal(lim("2001:db8:1:2::ffff", NOW), true);
  assert.equal(lim("2001:db8:1:2:abcd::9", NOW), false, "same /64");
  assert.equal(lim("203.0.113.1", NOW), true);
  assert.equal(lim("203.0.113.2", NOW), true);
  assert.equal(lim("203.0.113.3", NOW), true);
  assert.equal(lim("203.0.113.4", NOW), false, "total cap");
  assert.equal(lim("203.0.113.4", NOW + 601), true, "window passes");
});

test("route: paid, but the delivery cannot be recorded → still served (200), not a 503 forever", async () => {
  const broken = { get: async () => null, putIfAbsent: async () => { throw new Error("too large"); }, check: async () => {} };
  const { r } = await route({ store: broken });
  const p = paid(P);
  const res = await r(req(P, `L402 ${p.macaroon}:${p.preimage}`));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data, "the filings");
});

test("macaroon: a negative or oversized varint length is rejected at once (no loop, no crash)", () => {
  const negVarint = (k) => {
    let v = (-k) >>> 0;
    const out = [];
    for (let j = 0; j < 4; j++) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
    out.push(v & 0x7f);
    return out;
  };
  const ident = [0, 0, ...Array(64).fill(1)];
  const head = [2, 2, ident.length, ...ident, 0];
  const sec = [2, 1, 0x41, 5];
  const k = head.length + sec.length + 5 - (head.length - 1);
  const b = Buffer.from([...head, ...sec, ...negVarint(k), 0, 0, 6, 32, ...Array(32).fill(0)]);
  const t = Date.now();
  const v = verifyCredential({ secret: SECRET, macaroon: b.toString("base64"), preimage: "00".repeat(32), path: P, now: NOW });
  assert.equal(v.ok, false);
  assert.ok(Date.now() - t < 1000);
  const big = Buffer.alloc(5000, 2);
  assert.equal(verifyCredential({ secret: SECRET, macaroon: big.toString("base64"), preimage: "00".repeat(32), path: P, now: NOW }).ok, false);
});

test("secret: only hex of at least 32 bytes is accepted", () => {
  assert.equal(l402Secret({ L402_MACAROON_SECRET: "a".repeat(64) })?.length, 32);
  assert.equal(l402Secret({ L402_MACAROON_SECRET: "a".repeat(62) }), null);
  assert.equal(l402Secret({ L402_MACAROON_SECRET: "correct horse battery staple correct horse battery" }), null);
});

test("sats prices (set 2026-12-14) are advertised only while L402 is switched on", async () => {
  const { offeredSats } = await import("../../lib/l402.ts");
  const { L402_PRICES_SATS } = await import("../../lib/l402-prices.ts");
  assert.deepEqual(L402_PRICES_SATS, { company: 11, financials: 2, large_holdings: 2, signals: 21, filings: 11, us_stock: 11, us_signals: 21, neocloud: 2, neocloud_digest: 2, text: 11 });
  assert.equal(offeredSats("company", {}), null);
  const on = { L402_LIGHTNING_ADDRESS: "osd@example.com", L402_MACAROON_SECRET: "ab".repeat(32) };
  assert.equal(offeredSats("company", on), 11);
  assert.equal(offeredSats("signals", on), 21);
});
