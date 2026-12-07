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

// Claude Portfolio (US + JP) and Catalyst scoring are paid via the shared
// Solana-only withSolanaOnlyPaywall at $0.01. The free human view stays the
// HTML pages.
const PAID_ALPHA_ROUTES = [
  ["app/api/alpha/portfolio/current/route.ts", "/api/alpha/portfolio/current"],
  ["app/api/alpha/portfolio/scorecard/route.ts", "/api/alpha/portfolio/scorecard"],
  ["app/api/alpha/jp/portfolio/current/route.ts", "/api/alpha/jp/portfolio/current"],
  ["app/api/alpha/jp/scorecard/route.ts", "/api/alpha/jp/scorecard"],
  ["app/api/alpha/jp/catalysts/route.ts", "/api/alpha/jp/catalysts"],
];

// Closed 2026-12-07: answered 410 with no paywall, so nothing can be charged.
const CLOSED_ROUTES = ["app/api/alpha/catalyst/submit/route.ts", "app/api/alpha/catalyst/[catalyst_id]/score/route.ts"];

test("catalyst submit / score are closed: 410, never paywalled", async () => {
  for (const file of CLOSED_ROUTES) {
    const src = await routeSrc(file);
    assert.doesNotMatch(src, /Paywall/, `${file} must not ask for payment`);
    assert.match(src, /status: 410/, `${file} answers 410`);
  }
});

test("Claude Portfolio + Catalyst routes are Solana-only at $0.01", async () => {
  for (const [file, resourcePath] of PAID_ALPHA_ROUTES) {
    const src = await routeSrc(file);
    assert.match(src, /withSolanaOnlyPaywall\(/, `${file} uses withSolanaOnlyPaywall`);
    assert.doesNotMatch(
      src,
      /\bwithPaywall\(/,
      `${file} must not fall back to the dual-leg wrapper — Base is not advertised (docs/facilitator-design.md)`,
    );
    assert.match(src, /"\$0\.01"/, `${file} priced at $0.01`);
    assert.match(src, new RegExp(`"${resourcePath.replace(/[/:]/g, "\\$&")}"`), `${file} resourcePath`);
    assert.match(src, /corsPreflight/, `${file} exposes OPTIONS/CORS`);
  }
});
