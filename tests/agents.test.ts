import test from "node:test";
import assert from "node:assert/strict";
import {
  buildShortCase,
  buildSqueezeRiskCase,
  extractTradeIntent,
  proposeOrderPlan
} from "../packages/agents/src/index.ts";
import { makeEvidence, makeSignal } from "./fixtures";

test("agent fallback produces buy_to_cover intent for cover_short workflows with an active short", async () => {
  const signal = makeSignal({
    workflow: "cover_short",
    thesis: "Cover if the short starts squeezing or Alpaca risk limits tighten."
  });
  const evidence = makeEvidence({
    position: {
      assetId: "asset-tsla",
      symbol: "TSLA",
      side: "short",
      qty: -5,
      avgEntryPrice: 110,
      marketValue: -500,
      unrealizedPl: 50,
      unrealizedPlPercent: 0.1,
      currentPrice: 100,
      updatedAt: new Date().toISOString()
    }
  });

  const intent = await extractTradeIntent(signal, evidence);

  assert.equal(intent.workflow, "cover_short");
  assert.equal(intent.action, "buy_to_cover");
  assert.equal(intent.focus, "short");
});

test("agent fallback returns no_trade when short entry borrow or timing gates are broken", async () => {
  const signal = makeSignal();
  const evidence = makeEvidence({
    borrow: {
      shortable: false,
      easyToBorrow: false,
      eligibleToShort: false,
      maintenanceMarginRequirement: 75,
      overnightBorrowRisk: "high"
    },
    latency: {
      profile: "low_latency",
      maxSpreadBps: 60,
      maxQuoteAgeMs: 15000,
      quoteAgeMs: 18_000,
      spreadBps: 95,
      freshEnough: false,
      spreadWithinTolerance: false,
      entryReadiness: "blocked"
    }
  });

  const intent = await extractTradeIntent(signal, evidence);
  const shortCase = await buildShortCase(intent, evidence);
  const squeezeCase = await buildSqueezeRiskCase(intent, evidence);
  const plan = await proposeOrderPlan(intent, evidence, shortCase, squeezeCase);

  assert.equal(intent.action, "no_trade");
  assert.equal(plan.action, "no_trade");
  assert.equal(plan.side, "sell");
});
