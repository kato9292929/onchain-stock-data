import { test } from "node:test";
import assert from "node:assert/strict";
import { SettleError } from "@x402/core/types";
import { settleFailureLine } from "../../lib/x402.ts";

test("settle failure line: a facilitator's SettleError keeps its reason, message and status, not the payer", () => {
  const e = new SettleError(400, { success: false, errorReason: "insufficient_credits", errorMessage: "top up", payer: "7PVT", transaction: "", network: "solana:x" });
  const line = settleFailureLine("solana:x", e);
  assert.match(line, /network=solana:x/);
  assert.match(line, /status=400/);
  assert.match(line, /reason=insufficient_credits/);
  assert.match(line, /message=top up/);
  assert.doesNotMatch(line, /7PVT/);
});

test("settle failure line: a plain Error (HTTP failure) keeps its message, cut to 500 characters", () => {
  const line = settleFailureLine("solana:x", new Error("Facilitator settle failed (502): " + "x".repeat(900)));
  assert.match(line, /error=Error message=Facilitator settle failed \(502\)/);
  assert.ok(line.length < 700);
});

test("settle failure line: newlines in a facilitator message stay on one line", () => {
  const line = settleFailureLine("solana:x", new Error("a\nb\r\nc"));
  assert.doesNotMatch(line, /[\r\n]/);
});
