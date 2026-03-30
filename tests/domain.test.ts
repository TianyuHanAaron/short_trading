import test from "node:test";
import assert from "node:assert/strict";
import { SignalInputSchema } from "../packages/domain/src/index.ts";

test("SignalInputSchema normalizes cover workflows into buy-side short management", () => {
  const signal = SignalInputSchema.parse({
    symbol: "tsla",
    workflow: "cover_short",
    side: "sell",
    focus: "short",
    thesis: "Manage the short if squeeze pressure builds.",
    notionalUsd: 250,
    horizon: "intraday",
    mode: "paper",
    setupPreference: "auto",
    latencyProfile: "low_latency",
    maxSpreadBps: 45,
    maxQuoteAgeMs: 5000,
    universeSymbols: ["tsla", "nvda", "tsla"]
  });

  assert.equal(signal.workflow, "cover_short");
  assert.equal(signal.side, "buy");
  assert.equal(signal.focus, "short");
  assert.deepEqual(signal.universeSymbols, ["TSLA", "NVDA"]);
});

test("SignalInputSchema defaults manual-origin metadata for ordinary runs", () => {
  const signal = SignalInputSchema.parse({
    symbol: "AAPL",
    thesis: "Weak tape and broad market pressure make this worth a short review.",
    notionalUsd: 300,
    horizon: "swing",
    mode: "paper",
    setupPreference: "auto",
    latencyProfile: "low_latency",
    maxSpreadBps: 50,
    maxQuoteAgeMs: 8000,
    universeSymbols: ["aapl"]
  });

  assert.equal(signal.origin, "manual");
  assert.equal(signal.approvalStrategy, "manual");
  assert.equal(signal.sourceScanId, null);
  assert.equal(signal.sourceCandidateRank, null);
});
