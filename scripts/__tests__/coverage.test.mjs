/**
 * /coverage: the Solana rows must add up. The first row counts stocks once each; the issuer rows count tokens
 * (one stock can have a token from several issuers), and the rows say so.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { coverage, solanaTickerCount } = await import("../../lib/coverage.ts");

test("issuer rows are tokens and add up to the token list; the first row is stocks, counted once", async () => {
  const file = JSON.parse(readFileSync("data/solana-stocks.json", "utf8"));
  const rows = await coverage();
  const by = (id) => rows.find((r) => r.id === id);
  assert.equal(by("solana-all").count, solanaTickerCount(file.tokens));
  assert.match(by("solana-all").unit, /^stocks/);
  const issuers = ["xstocks", "ondo", "backpack"].map(by);
  for (const r of issuers) assert.equal(r.unit, "tokens", `${r.id} counts tokens`);
  assert.equal(issuers.reduce((n, r) => n + r.count, 0), file.tokens.length, "issuer tokens add up to the token list");
  assert.ok(file.tokens.length > by("solana-all").count, "more tokens than stocks: the overlap is real");
  assert.match(by("backpack").note, /add up to [\d,]+ tokens across [\d,]+ stocks/);
  assert.equal(by("sunrise").unit, "tokens");
});
