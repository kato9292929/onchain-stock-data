import { test } from "node:test";
import assert from "node:assert/strict";
import { BAZAAR_EXTENSION, x402Server } from "../../lib/x402.ts";

const decl = { info: { input: { type: "http", method: "GET", pathParams: { code: "7203" } } }, routeTemplate: "/api/edinet/company/:code" };
const signed = () => ({ x402Version: 2, resource: { url: "https://osd.x402jp.com/api/edinet/company/:code" }, accepted: { network: "eip155:137", amount: "750000000000000000", payTo: "0xb04c275C85ddb34CdF1A6f48A4A749f969377a6e" }, payload: { signature: "0xsig", authorization: { value: "750000000000000000", nonce: "0x01" } } });

test("bazaar: registered on the shared server", () => {
  assert.equal(x402Server.hasExtension("bazaar"), true);
});

test("bazaar: a payload without the extension gets the route's declaration before settle", async () => {
  const p = signed();
  const before = JSON.stringify({ accepted: p.accepted, payload: p.payload, resource: p.resource });
  await BAZAAR_EXTENSION.hooks.onBeforeSettle(decl, { paymentPayload: p });
  assert.deepEqual(p.extensions, { bazaar: decl });
  assert.equal(JSON.stringify({ accepted: p.accepted, payload: p.payload, resource: p.resource }), before, "signed parts untouched");
});

test("bazaar: other extensions are kept; a buyer's own bazaar extension is left as sent", async () => {
  const p = { ...signed(), extensions: { other: 1 } };
  await BAZAAR_EXTENSION.hooks.onBeforeSettle(decl, { paymentPayload: p });
  assert.deepEqual(p.extensions, { other: 1, bazaar: decl });
  const own = { info: { input: { type: "http", method: "GET" } } };
  const q = { ...signed(), extensions: { bazaar: own } };
  await BAZAAR_EXTENSION.hooks.onBeforeSettle(decl, { paymentPayload: q });
  assert.equal(q.extensions.bazaar, own);
});

test("bazaar: v1 payloads are not touched", async () => {
  const p = { x402Version: 1, payload: {} };
  await BAZAAR_EXTENSION.hooks.onBeforeSettle(decl, { paymentPayload: p });
  assert.equal(p.extensions, undefined);
});
