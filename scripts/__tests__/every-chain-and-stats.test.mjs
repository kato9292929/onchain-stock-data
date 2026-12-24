/**
 * 2026-12-25: every paid route on every chain (Solana USDC, JPYC on Polygon, USDC on Base and on Polygon, and
 * Lightning), and the records of what was paid and of the 402s (lib/pay-stats).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const x = await import("../../lib/x402.ts");
const { legPaidOn, decimalOf } = await import("../../lib/x402-route.ts");
const { evmRequirement } = await import("../../lib/receipts.ts");
const { evmRpcUrl } = await import("../../lib/evm-confirm.ts");
const ps = await import("../../lib/pay-stats.ts");

const header = (accepted) => Buffer.from(JSON.stringify({ x402Version: 2, accepted, payload: {} })).toString("base64");
const reqWith = (accepted) => new Request("https://osd.x402jp.com/api/edinet/company/7203", { headers: accepted ? { "PAYMENT-SIGNATURE": header(accepted) } : {} });
const legs = [
  x.buildSolanaOnlyRouteConfig(x.solanaUsdcUnits("5000"), "d", "/x").accepts[0],
  x.jpycLeg("0.75"),
  x.evmUsdcLeg(x.BASE_NETWORK, "5000"),
  x.evmUsdcLeg(x.POLYGON_NETWORK, "5000"),
];

test("a payment is held to the leg it names: Polygon USDC and Polygon JPYC are told apart by asset", () => {
  assert.equal(x.legMethod(legPaidOn(reqWith({ network: "eip155:137", asset: x.ASSET_POLYGON_USDC }), legs)), "polygon-usdc");
  assert.equal(x.legMethod(legPaidOn(reqWith({ network: "eip155:137", asset: x.ASSET_POLYGON_JPYC.toLowerCase() }), legs)), "polygon-jpyc");
  assert.equal(x.legMethod(legPaidOn(reqWith({ network: "eip155:8453", asset: x.ASSET_BASE_USDC }), legs)), "base-usdc");
  // Nothing named, or something not sold: the first leg (Solana), as before.
  assert.equal(x.legMethod(legPaidOn(reqWith(null), legs)), "solana-usdc");
  assert.equal(x.legMethod(legPaidOn(reqWith({ network: "eip155:1", asset: "0xdead" }), legs)), "solana-usdc");
});

test("USDC legs get a receipt requirement with Circle's EIP-712 domain, read on their own chain", () => {
  assert.deepEqual(evmRequirement(legs[2]), { network: "eip155:8453", payTo: x.PAY_TO_BASE_USDC, asset: x.ASSET_BASE_USDC, amount: "5000", extra: { name: "USD Coin", version: "2" } });
  assert.deepEqual(evmRequirement(legs[3]), { network: "eip155:137", payTo: x.PAY_TO_POLYGON_JPYC, asset: x.ASSET_POLYGON_USDC, amount: "5000", extra: { name: "USD Coin", version: "2" } });
  assert.equal(evmRequirement(legs[1]).asset, x.ASSET_POLYGON_JPYC);
  assert.equal(evmRequirement(legs[0]), null);
  assert.equal(evmRpcUrl("eip155:8453", {}), "https://mainnet.base.org");
  assert.equal(evmRpcUrl("eip155:137", {}), "https://polygon.drpc.org");
});

test("amounts are written as decimals", () => {
  assert.equal(decimalOf("5000", 6), "0.005");
  assert.equal(decimalOf("10000", 6), "0.01");
  assert.equal(decimalOf("750000000000000000", 18), "0.75");
  assert.equal(decimalOf("1500000000000000000", 18), "1.5");
});

test("routes count under their template, so a ticker does not make a counter of its own", () => {
  assert.equal(ps.routeKey("/api/edinet/company/7203"), "/api/edinet/company/:code");
  assert.equal(ps.routeKey("/api/edinet/7203"), "/api/edinet/:code");
  assert.equal(ps.routeKey("/api/edinet/signals?date=2026-12-24"), "/api/edinet/signals");
  assert.equal(ps.routeKey("/api/solana-stocks/AAPLx?view=full"), "/api/solana-stocks/:ticker");
  assert.equal(ps.routeKey("/api/solana-stocks/signals?date=2026-12-24"), "/api/solana-stocks/signals");
  assert.equal(ps.routeKey("/api/neocloud/CRWV?view=full"), "/api/neocloud/:ticker");
  assert.equal(ps.routeKey("/api/neocloud/digest?view=full"), "/api/neocloud/digest");
});

test("records: one per payment, the same payment again is a refetch, 402s only as counts, own payers marked", async () => {
  const store = new ps.MemoryStatsStore();
  const at = "2026-12-25T01:00:00.000Z";
  const paid = (method, tx, payer, path = "/api/edinet/company/7203") => ({ kind: "paid", record: { at, path, method, amount: "0.005", unit: "USDC", tx, payer, user_agent: "agent/1" } });
  await ps.recordStat(store, paid("solana-usdc", "SIG1", "PhantomOwn"));
  await ps.recordStat(store, paid("base-usdc", "0xaa", "0xA13111A6A4BAC4432C7626566FD93653D78DEB4A"));
  await ps.recordStat(store, paid("base-usdc", "0xaa", "0xa13111a6a4bac4432c7626566fd93653d78deb4a")); // the same tx again
  await ps.recordStat(store, paid("polygon-usdc", "0xbb", "0x1111111111111111111111111111111111111111", "/api/neocloud/CRWV?view=full"));
  await ps.recordStat(store, { kind: "paid", record: { at, path: "/api/edinet/7203", method: "l402", amount: "2", unit: "sats", payment_hash: "ph", user_agent: "ln" } });
  await ps.recordStat(store, { kind: "refetch", method: "l402", path: "/api/edinet/7203", at });
  for (let i = 0; i < 3; i++) await ps.recordStat(store, { kind: "challenge", path: "/api/edinet/company/7203", user_agent: "bot/2", at });
  await ps.recordStat(store, { kind: "challenge", path: "/api/neocloud/CRWV?view=full", user_agent: "", at });

  const own = ps.ownPayers({ OSD_OWN_PAYERS: "0xa13111a6a4bac4432c7626566fd93653d78deb4a, PhantomOwn" });
  const s = await ps.readStats(store, ["2026-12-25"], own);
  const d = s.days[0];
  assert.equal(d.payments.total, 4);
  assert.equal(d.payments.own, 2);
  assert.equal(d.payments.external, 2);
  assert.deepEqual(d.payments.by_method, { "solana-usdc": 1, "base-usdc": 1, "polygon-usdc": 1, l402: 1 });
  assert.equal(d.payments.by_path["/api/neocloud/:ticker"], 1);
  assert.deepEqual(d.refetches, { total: 2, by_method: { "base-usdc": 1, l402: 1 } });
  assert.deepEqual(d.http402, { total: 4, by_path: { "/api/edinet/company/:code": 3, "/api/neocloud/:ticker": 1 } });
  assert.deepEqual(s.top_user_agents_402, [{ user_agent: "bot/2", count: 3 }, { user_agent: "(none)", count: 1 }]);
  assert.equal(d.records.find((r) => r.method === "l402").own, false);
  // No IP address is ever written.
  assert.doesNotMatch(JSON.stringify([...store.lists.values(), ...[...store.hashes.values()].map((h) => [...h.keys()])]), /\d+\.\d+\.\d+\.\d+/);
});

test("date ranges: UTC dates, in order, at most 92 days", () => {
  assert.deepEqual(ps.dateRange("2026-12-30", "2027-01-01"), ["2026-12-30", "2026-12-31", "2027-01-01"]);
  assert.equal(ps.dateRange("2026-12-02", "2026-12-01"), null);
  assert.equal(ps.dateRange("2026-01-01", "2026-12-31"), null);
  assert.equal(ps.dateRange("2026-13-01", "2026-13-02"), null);
});

test("the stats endpoint is not public", async () => {
  process.env.INTERNAL_API_KEY = "k";
  const { GET } = await import("../../app/api/internal/stats/route.ts");
  const { NextRequest } = await import("next/server");
  assert.equal((await GET(new NextRequest("https://osd.x402jp.com/api/internal/stats?from=2026-12-25"))).status, 401);
  const r = await GET(new NextRequest("https://osd.x402jp.com/api/internal/stats?from=2026-12-25&to=2026-12-01", { headers: { "x-internal-key": "k" } }));
  assert.equal(r.status, 400);
});
