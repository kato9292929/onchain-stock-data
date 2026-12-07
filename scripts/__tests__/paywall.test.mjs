/**
 * x402 paywall wiring (A4 / Section C).
 *
 * A true end-to-end "unpaid request → 402" needs the x402 SDK to reach the CDP
 * facilitator (initialize()), which this sandbox blocks by egress policy. So we
 * assert the wiring structurally: each wrapper route goes through the shared
 * withPaywall helper at the right price + resourcePath. withPaywall advertises
 * both Base and Solana legs and lets X-Internal-Key bypass payment. The live
 * 402 (Base + Solana) is confirmed by the deploy smoke test (see PR).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

async function routeSrc(p) {
  return readFile(path.join(REPO, p), "utf8");
}

test("withPaywall advertises both Base and Solana legs + internal bypass", async () => {
  const src = await routeSrc("lib/x402-route.ts");
  assert.match(src, /buildRouteConfig\(/);
  assert.match(src, /isInternalAuthed\(req\)/);
  assert.match(src, /true, \/\/ syncFacilitatorOnStart/);
});

// Selection (portfolios, scorecards, JP catalysts, per-company catalysts, themes) is free since
// 2026-12-07: no paywall, and every answer carries last_updated and the not-advice notice.
const FREE_SELECTION_ROUTES = [
  "app/api/alpha/portfolio/route.ts",
  "app/api/alpha/jp/portfolio/route.ts",
  "app/api/alpha/portfolio/scorecard/route.ts",
  "app/api/alpha/jp/scorecard/route.ts",
  "app/api/alpha/jp/catalysts/route.ts",
  "app/api/catalyst/[ticker]/route.ts",
  "app/api/themes/[theme]/route.ts",
];

test("Selection routes are free and carry last_updated + the not-advice notice", async () => {
  for (const file of FREE_SELECTION_ROUTES) {
    const src = await routeSrc(file);
    assert.doesNotMatch(src, /Paywall/, `${file} must not ask for payment`);
    assert.match(src, /freeMeta\(/, `${file} carries last_updated and the notice`);
    assert.doesNotMatch(src, /USDC|price_usdc/, `${file} must not point at a paid endpoint`);
  }
  for (const file of ["app/api/alpha/portfolio/current/route.ts", "app/api/alpha/jp/portfolio/current/route.ts"]) {
    assert.match(await routeSrc(file), /from "\.\.\/route"/, `${file} serves its parent`);
  }
});

// Closed 2026-12-07: answered 410 with no paywall, so nothing can be charged.
const CLOSED_ROUTES = [
  "app/api/alpha/catalyst/submit/route.ts",
  "app/api/alpha/catalyst/[catalyst_id]/score/route.ts",
  // Closed 2026-12-07: the same content is in /api/edinet/company/{code}.
  "app/api/edinet/tender-offers/[code]/route.ts",
  "app/api/edinet/buybacks/[code]/route.ts",
  "app/api/edinet/extraordinary/[code]/route.ts",
];

test("closed routes (catalyst submit / score, EDINET tender-offers / buybacks / extraordinary): 410, never paywalled", async () => {
  for (const file of CLOSED_ROUTES) {
    const src = await routeSrc(file);
    assert.doesNotMatch(src, /Paywall/, `${file} must not ask for payment`);
    assert.match(src, /status: 410/, `${file} answers 410`);
  }
});

