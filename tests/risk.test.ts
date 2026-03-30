import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRisk } from "../packages/risk/src/index.ts";
import { makeEvidence, makeOrderPlan, makeSignal } from "./fixtures";

test("risk blocks intraday short entries that would trip PDT protection", () => {
  const signal = makeSignal({ horizon: "intraday" });
  const evidence = makeEvidence({
    account: {
      ...makeEvidence().account!,
      equity: 24_500,
      daytradeCount: 3
    }
  });
  const orderPlan = makeOrderPlan();

  const decision = evaluateRisk(signal, orderPlan, evidence);

  assert.equal(decision.blocked, true);
  assert.equal(decision.approved, false);
  assert.match(decision.reasons.join(" "), /PDT protection/i);
});

test("risk allows buy_to_cover when there is an active short position and fresh quotes", () => {
  const signal = makeSignal({
    workflow: "cover_short",
    thesis: "Cover the short if risk or squeeze pressure requires exit."
  });
  const evidence = makeEvidence({
    position: {
      assetId: "asset-tsla",
      symbol: "TSLA",
      side: "short",
      qty: -8,
      avgEntryPrice: 112,
      marketValue: -800,
      unrealizedPl: 96,
      unrealizedPlPercent: 0.12,
      currentPrice: 100,
      updatedAt: new Date().toISOString()
    }
  });
  const orderPlan = makeOrderPlan({
    side: "buy",
    action: "buy_to_cover",
    orderType: "market",
    limitPrice: null
  });

  const decision = evaluateRisk(signal, orderPlan, evidence);

  assert.equal(decision.blocked, false);
  assert.equal(decision.approved, true);
  assert.equal(decision.executionAction, "buy_to_cover");
});

test("risk blocks opposite-side open orders to avoid Alpaca wash-trade conflicts", () => {
  const signal = makeSignal();
  const evidence = makeEvidence({
    recentOrders: [
      {
        id: "order-1",
        clientOrderId: "client-1",
        symbol: "TSLA",
        side: "buy",
        type: "limit",
        status: "new",
        timeInForce: "day",
        limitPrice: 100,
        stopPrice: null,
        extendedHours: false,
        submittedAt: new Date().toISOString(),
        filledAt: null,
        filledQty: null,
        filledAvgPrice: null,
        notionalUsd: 500,
        qty: 5,
        cancelRequestedAt: null,
        replacedAt: null,
        replacedBy: null,
        replaces: null,
        updatedAt: new Date().toISOString()
      }
    ]
  });
  const orderPlan = makeOrderPlan();

  const decision = evaluateRisk(signal, orderPlan, evidence);

  assert.equal(decision.blocked, true);
  assert.match(decision.reasons.join(" "), /wash-trade protection/i);
});

test("risk can allow policy-approved live auto-entry when live_auto mode is enabled", () => {
  const signal = makeSignal({
    mode: "live",
    origin: "auto_entry",
    approvalStrategy: "policy"
  });
  const evidence = makeEvidence();
  const orderPlan = makeOrderPlan();

  const decision = evaluateRisk(signal, orderPlan, evidence);

  assert.equal(decision.blocked, false);
  assert.equal(decision.approved, true);
  assert.equal(decision.requiresApproval, false);
  assert.equal(decision.approvalMode, "policy");
});

test("risk still requires manual approval for ordinary live runs", () => {
  const signal = makeSignal({
    mode: "live",
    origin: "manual",
    approvalStrategy: "manual"
  });
  const evidence = makeEvidence();
  const orderPlan = makeOrderPlan();

  const decision = evaluateRisk(signal, orderPlan, evidence);

  assert.equal(decision.blocked, false);
  assert.equal(decision.approved, true);
  assert.equal(decision.requiresApproval, true);
  assert.equal(decision.approvalMode, "manual");
});
