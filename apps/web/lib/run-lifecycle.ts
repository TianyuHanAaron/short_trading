import {
  appendAudit,
  createRun,
  getRun,
  updateRun,
  updateStatus
} from "@mvp/db";
import {
  cancelAlpacaOrder,
  collectEvidence,
  replaceAlpacaOrder
} from "@mvp/data";
import {
  SignalInputSchema,
  type AlpacaOrderSnapshot,
  type ExecutionResult,
  type OrderPlan,
  type SignalInput
} from "@mvp/domain";
import { evaluateRisk } from "@mvp/risk";
import { refreshRunTelemetry } from "@mvp/telemetry";

function buildClientOrderId(runId: string, orderPlan: OrderPlan) {
  const runKey = runId.split("-")[0];
  const side = orderPlan.side.slice(0, 1);
  const action = orderPlan.action.slice(0, 2);
  return `mvp-${runKey}-${orderPlan.symbol}-${side}${action}-${Date.now()}`.slice(0, 48);
}

function mapBrokerStatus(status: string | null | undefined): ExecutionResult["status"] {
  switch ((status ?? "").toLowerCase()) {
    case "filled":
      return "filled";
    case "partially_filled":
    case "partiallyfilled":
      return "partially_filled";
    case "canceled":
      return "canceled";
    case "expired":
      return "expired";
    case "rejected":
    case "order_cancel_rejected":
    case "order_replace_rejected":
      return "rejected";
    case "accepted":
    case "pending_new":
    case "pending_cancel":
    case "pending_replace":
    case "new":
    case "done_for_day":
    case "calculated":
    case "stopped":
    case "suspended":
      return "accepted";
    default:
      return "submitted";
  }
}

function buildLifecycleMessage(prefix: string, order: AlpacaOrderSnapshot | null) {
  if (!order) {
    return prefix;
  }

  return `${prefix} Current broker state is ${order.status}.`;
}

function canReplaceExistingOrder(order: AlpacaOrderSnapshot | null | undefined) {
  if (!order) {
    return false;
  }

  return (
    order.type === "limit" &&
    ["new", "accepted", "pending_new", "partially_filled"].includes(order.status.toLowerCase())
  );
}

async function finalizeRunFromExecution(runId: string, executionResult: ExecutionResult) {
  await updateRun(runId, { executionResult });

  if (executionResult.status === "filled" || executionResult.status === "simulated") {
    await updateStatus(runId, "completed", executionResult.message);
    await refreshRunTelemetry(runId);
    return getRun(runId);
  }

  if (executionResult.status === "canceled") {
    await updateStatus(runId, "canceled", executionResult.message);
    await refreshRunTelemetry(runId);
    return getRun(runId);
  }

  if (executionResult.status === "rejected") {
    await updateStatus(runId, "rejected", executionResult.message);
    await refreshRunTelemetry(runId);
    return getRun(runId);
  }

  if (executionResult.status === "failed" || executionResult.status === "expired") {
    await updateStatus(runId, "failed", executionResult.message);
    await refreshRunTelemetry(runId);
    return getRun(runId);
  }

  await updateStatus(runId, "executing", executionResult.message);
  await refreshRunTelemetry(runId);
  return getRun(runId);
}

export async function cancelRunOrderFromWeb(runId: string) {
  const run = await getRun(runId);
  if (!run?.executionResult) {
    throw new Error("Run has no execution result to cancel.");
  }
  if (run.executionResult.provider !== "alpaca" || !run.executionResult.brokerOrderId) {
    throw new Error("Only Alpaca-backed runs can be canceled.");
  }

  const order = await cancelAlpacaOrder(run.executionResult.brokerOrderId);
  const executionResult: ExecutionResult = {
    ...run.executionResult,
    status: order ? mapBrokerStatus(order.status) : "accepted",
    brokerStatus: order?.status ?? "pending_cancel",
    order: order ?? run.executionResult.order,
    message: buildLifecycleMessage(
      `Cancel requested for Alpaca order ${run.executionResult.brokerOrderId}.`,
      order
    )
  };

  await appendAudit(runId, "broker", "Cancel requested for broker order.", {
    brokerOrderId: run.executionResult.brokerOrderId
  });
  return finalizeRunFromExecution(runId, executionResult);
}

export async function replaceRunOrderFromWeb(
  runId: string,
  patch: {
    notionalUsd?: number;
    limitPrice?: number | null;
    timeInForce?: "day" | "gtc";
  }
) {
  const run = await getRun(runId);
  if (!run?.orderPlan || !run.executionResult || !run.evidencePack) {
    throw new Error("Run is missing the order or evidence required for replacement.");
  }
  if (run.executionResult.provider !== "alpaca" || !run.executionResult.brokerOrderId) {
    throw new Error("Only Alpaca-backed runs can be replaced.");
  }
  if (!canReplaceExistingOrder(run.executionResult.order ?? null)) {
    throw new Error("This order is not currently replaceable. Cancel it and submit a new order instead.");
  }

  const draftOrderPlan: OrderPlan = {
    ...run.orderPlan,
    notionalUsd: patch.notionalUsd ?? run.orderPlan.notionalUsd,
    limitPrice:
      patch.limitPrice === undefined ? run.orderPlan.limitPrice ?? null : patch.limitPrice,
    timeInForce: patch.timeInForce ?? run.orderPlan.timeInForce
  };

  const freshEvidence =
    run.signal.mode === "analysis"
      ? run.evidencePack
      : await collectEvidence(run.signal, draftOrderPlan.symbol);
  const riskDecision = evaluateRisk(run.signal, draftOrderPlan, freshEvidence);

  if (riskDecision.blocked || !riskDecision.approved) {
    throw new Error(riskDecision.reasons.join(" ") || "Risk engine rejected the replacement order.");
  }

  const nextOrderPlan: OrderPlan = {
    ...draftOrderPlan,
    notionalUsd: riskDecision.finalNotionalUsd
  };
  const referencePrice =
    nextOrderPlan.limitPrice ??
    freshEvidence.quote?.askPrice ??
    freshEvidence.quote?.lastTradePrice ??
    freshEvidence.latestPrice;
  if (referencePrice == null || referencePrice <= 0) {
    throw new Error("Cannot replace this order without a usable price reference.");
  }

  const qty = Math.floor(nextOrderPlan.notionalUsd / referencePrice);
  if (qty <= 0) {
    throw new Error("Replacement order must resolve to at least one whole share.");
  }

  const payload = {
    qty,
    limit_price: nextOrderPlan.limitPrice ?? referencePrice,
    time_in_force: nextOrderPlan.timeInForce,
    client_order_id: buildClientOrderId(runId, nextOrderPlan)
  };
  const order = await replaceAlpacaOrder(run.executionResult.brokerOrderId, payload);
  const executionResult: ExecutionResult = {
    ...run.executionResult,
    status: mapBrokerStatus(order.status),
    brokerOrderId: order.id,
    clientOrderId: order.clientOrderId,
    brokerStatus: order.status,
    order,
    submittedPayload: payload as unknown as Record<string, unknown>,
    message: buildLifecycleMessage(
      `Replacement submitted for Alpaca order ${run.executionResult.brokerOrderId}.`,
      order
    )
  };

  await updateRun(runId, {
    orderPlan: nextOrderPlan,
    evidencePack: freshEvidence,
    riskDecision,
    executionResult
  });
  await appendAudit(runId, "broker", "Submitted replacement for broker order.", {
    brokerOrderId: run.executionResult.brokerOrderId,
    nextOrderPlan
  });
  await updateStatus(runId, "executing", executionResult.message);
  await refreshRunTelemetry(runId);
  return getRun(runId);
}

export async function createCoverRunFromWeb(
  sourceRunId: string,
  options?: {
    notionalUsd?: number;
    mode?: SignalInput["mode"];
    thesis?: string;
  }
) {
  const sourceRun = await getRun(sourceRunId);
  if (!sourceRun) {
    throw new Error(`Run ${sourceRunId} not found`);
  }

  const symbol = sourceRun.tradeIntent?.selectedSymbol ?? sourceRun.signal.symbol;
  const signal = SignalInputSchema.parse({
    ...sourceRun.signal,
    symbol,
    workflow: "cover_short",
    side: "buy",
    focus: "short",
    thesis:
      options?.thesis ??
      `Manage and cover the active short in ${symbol} if squeeze risk, execution conditions, or thesis deterioration require exit.`,
    notionalUsd:
      options?.notionalUsd ??
      sourceRun.riskDecision?.finalNotionalUsd ??
      sourceRun.orderPlan?.notionalUsd ??
      sourceRun.signal.notionalUsd,
    mode: options?.mode ?? sourceRun.signal.mode,
    universeSymbols: [symbol]
  });

  const coverRun = await createRun(signal);
  await appendAudit(
    coverRun.id,
    "cover",
    "Created a short-cover run from an existing short workflow.",
    {
      sourceRunId
    }
  );
  return getRun(coverRun.id);
}
