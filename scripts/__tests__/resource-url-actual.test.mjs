// 2026-12-09: the 402's resource.url was the route template (…/company/:code); the CDP Bazaar lists the URL it saw
// paid and templates it itself. resource.url is now the URL requested, on the public host; accepts are untouched.
import { test } from "node:test";
import assert from "node:assert/strict";

const { actualResourceInfo, x402Server, SERVICE_NAME_EDINET } = await import("../../lib/x402.ts");
const tmpl = { url: "https://osd.x402jp.com/api/edinet/company/:code", description: "d", mimeType: "" };

test("the requested URL, on the public host, with its query", () => {
  const r = actualResourceInfo(tmpl, "https://osd-coral.vercel.app/api/edinet/company/7203?view=full");
  assert.equal(r.url, "https://osd.x402jp.com/api/edinet/company/7203?view=full");
  assert.equal(r.mimeType, "application/json");
  assert.equal(r.serviceName, SERVICE_NAME_EDINET);
  assert.equal(r.description, "d");
});

test("non-EDINET routes get the site name; no URL leaves it alone", () => {
  assert.equal(actualResourceInfo(tmpl, "https://osd.x402jp.com/api/neocloud/digest").serviceName, "Onchain Stock Data");
  assert.equal(actualResourceInfo(tmpl, undefined), tmpl);
  assert.equal(actualResourceInfo(tmpl, "not a url"), tmpl);
});

test("createPaymentRequiredResponse rewrites resource only, never accepts", async () => {
  const accepts = [{ scheme: "exact", network: "eip155:137", amount: "750000000000000000", asset: "0xE7C3", payTo: "0xb04c", maxTimeoutSeconds: 300, extra: { resource: tmpl.url } }];
  const ctx = { request: { adapter: { getUrl: () => "https://osd.x402jp.com/api/edinet/company/7203" } } };
  const out = await x402Server.createPaymentRequiredResponse(accepts, { ...tmpl }, "Payment required", undefined, ctx);
  assert.equal(out.resource.url, "https://osd.x402jp.com/api/edinet/company/7203");
  assert.deepEqual(out.accepts, accepts);
});
