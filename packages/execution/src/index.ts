import { appConfig, hasAlpaca } from "@mvp/config";
import {
  cancelAlpacaOrder,
  collectEvidence,
  getAlpacaOrderByClientId,
  getAlpacaOrderById,
  replaceAlpacaOrder
} from "@mvp/data";
import type {
  AlpacaOrderSnapshot,
  AlpacaTradeUpdate,
  EvidencePack,
  ExecutionResult,
  OrderPlan,
  SignalInput
} from "@mvp/domain";
import { AlpacaTradeUpdateSchema } from "@mvp/domain";

export type ExecuteOrderInput = {
  signal: SignalInput;
  orderPlan: OrderPlan;
  evidencePack: EvidencePack;
};

type ExecuteOptions = {
  runId?: string;
};

export type ReplaceOrderInput = {
  executionResult: ExecutionResult;
  signal: SignalInput;
  orderPlan: OrderPlan;
  evidencePack: EvidencePack;
  runId?: string;
};

type PreparedOrderPayload = {
  symbol: string;
  side: "buy" | "sell";
  type: "market" | "limit";
  time_in_force: "day" | "gtc";
  client_order_id: string;
  extended_hours?: boolean;
  limit_price?: number;
  qty?: number;
  notional?: number;
};

function buildClientOrderId(runId: string | undefined, orderPlan: OrderPlan) {
  const runKey = runId ? runId.split("-")[0] : "manual";
  const side = orderPlan.side.slice(0, 1);
  const action = orderPlan.action.slice(0, 2);
  return `mvp-${runKey}-${orderPlan.symbol}-${side}${action}-${Date.now()}`.slice(0, 48);
}

function mapBrokerStatus(status: string | null | undefined): ExecutionResult["status"] {
  switch ((status ?? "").toLowerCase()) {
    case "filled":
      return "filled";
    case "partially_filled":
      return "partially_filled";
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

export function isExecutionFinal(result: ExecutionResult | null | undefined) {
  if (!result) {
    return false;
  }

  return ["simulated", "filled", "canceled", "expired", "rejected", "failed"].includes(
    result.status
  );
}

function buildExecutionMessage(order: AlpacaOrderSnapshot) {
  switch (mapBrokerStatus(order.status)) {
    case "filled":
      return `Order ${order.id} filled on Alpaca.`;
    case "partially_filled":
      return `Order ${order.id} is partially filled on Alpaca.`;
    case "canceled":
      return `Order ${order.id} was canceled on Alpaca.`;
    case "expired":
      return `Order ${order.id} expired on Alpaca.`;
    case "rejected":
      return `Order ${order.id} was rejected on Alpaca.`;
    case "accepted":
      return `Order ${order.id} is accepted and awaiting further Alpaca updates.`;
    default:
      return `Order ${order.id} was submitted to Alpaca.`;
  }
}

function buildLifecycleMessage(prefix: string, order: AlpacaOrderSnapshot | null) {
  if (!order) {
    return prefix;
  }

  return `${prefix} Current broker state is ${order.status}.`;
}

function requirePreparedValue(
  value: number | null | undefined,
  message: string
): number {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    throw new Error(message);
  }
  return value;
}

async function refreshExecutionEvidence(input: ExecuteOrderInput) {
  if (input.signal.mode === "analysis") {
    return input.evidencePack;
  }

  try {
    return await collectEvidence(input.signal, input.orderPlan.symbol);
  } catch {
    return input.evidencePack;
  }
}

function prepareAlpacaPayload(
  input: ExecuteOrderInput,
  options?: ExecuteOptions
): PreparedOrderPayload {
  const { orderPlan, evidencePack } = input;
  const clientOrderId = buildClientOrderId(options?.runId, orderPlan);
  const payload: PreparedOrderPayload = {
    symbol: orderPlan.symbol,
    side: orderPlan.side,
    type: orderPlan.orderType,
    time_in_force: orderPlan.timeInForce,
    client_order_id: clientOrderId
  };

  if (orderPlan.extendedHours) {
    payload.extended_hours = true;
  }

  if (orderPlan.orderType === "limit") {
    payload.limit_price = requirePreparedValue(
      orderPlan.limitPrice ?? evidencePack.latestPrice,
      "Limit orders require a limit price."
    );
  }

  const referencePrice =
    orderPlan.orderType === "limit"
      ? payload.limit_price ?? null
      : evidencePack.quote?.askPrice ??
        evidencePack.quote?.lastTradePrice ??
        evidencePack.latestPrice;

  if (orderPlan.action === "buy_to_cover") {
    const positionQty = Math.abs(evidencePack.position?.qty ?? 0);
    const price = requirePreparedValue(
      referencePrice ?? evidencePack.position?.currentPrice ?? evidencePack.position?.avgEntryPrice,
      "Cannot derive a buy-to-cover quantity without a usable price."
    );
    const rawQty = orderPlan.notionalUsd / price;
    const qty = Math.min(positionQty, Math.floor(rawQty));
    payload.side = "buy";
    payload.qty = requirePreparedValue(qty, "Prepared buy-to-cover quantity must be positive.");
    return payload;
  }

  const price = requirePreparedValue(
    referencePrice,
    "Cannot derive a short sell quantity without a usable live ask reference."
  );
  const shortQty = Math.floor(orderPlan.notionalUsd / price);
  payload.qty = requirePreparedValue(
    shortQty,
    "Prepared short sell quantity must be at least one whole share."
  );
  return payload;
}

async function submitAlpaca(
  input: ExecuteOrderInput,
  options?: ExecuteOptions
): Promise<ExecutionResult> {
  if (input.orderPlan.action === "no_trade") {
    return {
      provider: "simulated",
      status: "simulated",
      brokerOrderId: null,
      clientOrderId: null,
      requestId: null,
      brokerStatus: null,
      message: "No executable short order was produced, so no broker order was submitted.",
      tradeUpdates: [],
      submittedPayload: null,
      raw: input.orderPlan
    };
  }

  if (!hasAlpaca()) {
    return {
      provider: "simulated",
      status: "simulated",
      brokerOrderId: null,
      clientOrderId: null,
      requestId: null,
      brokerStatus: null,
      message: "Alpaca credentials not configured; execution was simulated locally.",
      tradeUpdates: [],
      submittedPayload: null,
      raw: input.orderPlan
    };
  }

  const freshEvidence = await refreshExecutionEvidence(input);
  const preparedInput = {
    ...input,
    evidencePack: freshEvidence
  };

  let payload: PreparedOrderPayload;

  try {
    payload = prepareAlpacaPayload(preparedInput, options);
  } catch (error) {
    return {
      provider: "alpaca",
      status: "failed",
      brokerOrderId: null,
      clientOrderId: null,
      requestId: null,
      brokerStatus: null,
      message:
        error instanceof Error ? `Order preparation failed: ${error.message}` : "Order preparation failed.",
      tradeUpdates: [],
      submittedPayload: null,
      raw: preparedInput
    };
  }

  const response = await fetch(`${appConfig.alpacaBaseUrl}/v2/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "APCA-API-KEY-ID": appConfig.alpacaApiKey,
      "APCA-API-SECRET-KEY": appConfig.alpacaSecretKey
    },
    body: JSON.stringify(payload)
  });

  const requestId = response.headers.get("x-request-id");
  const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;

  if (!response.ok || !raw) {
    return {
      provider: "alpaca",
      status: response.status >= 400 && response.status < 500 ? "rejected" : "failed",
      brokerOrderId: null,
      clientOrderId: payload.client_order_id,
      requestId,
      brokerStatus: null,
      message: `Alpaca order submission failed: ${response.status} ${response.statusText}`,
      tradeUpdates: [],
      submittedPayload: payload as unknown as Record<string, unknown>,
      raw
    };
  }

  const order = mapOrderSnapshotFromAny(raw);
  return {
    provider: "alpaca",
    status: mapBrokerStatus(order.status),
    brokerOrderId: order.id,
    clientOrderId: order.clientOrderId,
    requestId,
    brokerStatus: order.status,
    message: buildExecutionMessage(order),
    order,
    tradeUpdates: [],
    submittedPayload: payload as unknown as Record<string, unknown>,
    raw
  };
}

function mapOrderSnapshotFromAny(raw: Record<string, unknown>) {
  return {
    id: String(raw.id ?? ""),
    clientOrderId: raw.client_order_id == null ? null : String(raw.client_order_id),
    symbol: String(raw.symbol ?? ""),
    side: (raw.side as "buy" | "sell" | undefined) ?? "buy",
    status: String(raw.status ?? "unknown"),
    type: String(raw.type ?? "unknown"),
    timeInForce: String(raw.time_in_force ?? ""),
    orderClass: raw.order_class == null ? null : String(raw.order_class),
    qty: raw.qty == null ? null : Number(raw.qty),
    notionalUsd: raw.notional == null ? null : Number(raw.notional),
    filledQty: raw.filled_qty == null ? null : Number(raw.filled_qty),
    filledAvgPrice: raw.filled_avg_price == null ? null : Number(raw.filled_avg_price),
    limitPrice: raw.limit_price == null ? null : Number(raw.limit_price),
    stopPrice: raw.stop_price == null ? null : Number(raw.stop_price),
    extendedHours: raw.extended_hours == null ? null : Boolean(raw.extended_hours),
    submittedAt: raw.submitted_at == null ? null : String(raw.submitted_at),
    filledAt: raw.filled_at == null ? null : String(raw.filled_at),
    cancelRequestedAt: raw.cancel_requested_at == null ? null : String(raw.cancel_requested_at),
    canceledAt: raw.canceled_at == null ? null : String(raw.canceled_at),
    expiredAt: raw.expired_at == null ? null : String(raw.expired_at),
    failedAt: raw.failed_at == null ? null : String(raw.failed_at),
    replacedAt: raw.replaced_at == null ? null : String(raw.replaced_at),
    replacedBy: raw.replaced_by == null ? null : String(raw.replaced_by),
    replaces: raw.replaces == null ? null : String(raw.replaces),
    updatedAt:
      raw.updated_at == null
        ? raw.submitted_at == null
          ? new Date().toISOString()
          : String(raw.submitted_at)
        : String(raw.updated_at),
    raw
  } satisfies AlpacaOrderSnapshot;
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

export async function reconcileExecutionResult(
  result: ExecutionResult
): Promise<ExecutionResult> {
  if (result.provider !== "alpaca") {
    return result;
  }

  const order =
    (result.brokerOrderId ? await getAlpacaOrderById(result.brokerOrderId) : null) ??
    (result.clientOrderId ? await getAlpacaOrderByClientId(result.clientOrderId) : null);

  if (!order) {
    return result;
  }

  return {
    ...result,
    status: mapBrokerStatus(order.status),
    brokerOrderId: order.id,
    clientOrderId: order.clientOrderId,
    brokerStatus: order.status,
    order,
    message: buildExecutionMessage(order)
  };
}

export async function cancelExecutionOrder(
  result: ExecutionResult
): Promise<ExecutionResult> {
  if (result.provider !== "alpaca" || !result.brokerOrderId) {
    throw new Error("Only Alpaca execution results with a broker order ID can be canceled.");
  }

  const order = await cancelAlpacaOrder(result.brokerOrderId);
  return {
    ...result,
    status: order ? mapBrokerStatus(order.status) : "accepted",
    brokerStatus: order?.status ?? "pending_cancel",
    order: order ?? result.order,
    message: buildLifecycleMessage(`Cancel requested for Alpaca order ${result.brokerOrderId}.`, order)
  };
}

export async function replaceExecutionOrder(
  input: ReplaceOrderInput
): Promise<ExecutionResult> {
  const { executionResult, signal, orderPlan, evidencePack, runId } = input;
  if (executionResult.provider !== "alpaca" || !executionResult.brokerOrderId) {
    throw new Error("Only Alpaca execution results with a broker order ID can be replaced.");
  }

  if (!canReplaceExistingOrder(executionResult.order ?? null)) {
    throw new Error("This order is not currently replaceable. Cancel it and submit a new order instead.");
  }

  const freshEvidence =
    signal.mode === "analysis"
      ? evidencePack
      : await refreshExecutionEvidence({
          signal,
          orderPlan,
          evidencePack
        });
  const prepared = prepareAlpacaPayload(
    {
      signal,
      orderPlan,
      evidencePack: freshEvidence
    },
    { runId }
  );

  const payload = {
    qty: prepared.qty,
    limit_price: prepared.limit_price,
    time_in_force: prepared.time_in_force,
    client_order_id: prepared.client_order_id
  };
  const order = await replaceAlpacaOrder(executionResult.brokerOrderId, payload);

  return {
    ...executionResult,
    status: mapBrokerStatus(order.status),
    brokerOrderId: order.id,
    clientOrderId: order.clientOrderId,
    brokerStatus: order.status,
    order,
    submittedPayload: payload as unknown as Record<string, unknown>,
    message: buildLifecycleMessage(`Replacement submitted for Alpaca order ${executionResult.brokerOrderId}.`, order)
  };
}

export function applyTradeUpdate(
  result: ExecutionResult,
  update: AlpacaTradeUpdate
): ExecutionResult {
  const existing = result.tradeUpdates ?? [];
  const duplicate = existing.some(
    (item) =>
      item.event === update.event &&
      item.executionId === update.executionId &&
      item.timestamp === update.timestamp
  );

  return {
    ...result,
    status:
      update.event === "partial_fill"
        ? "partially_filled"
        : update.event === "fill"
          ? "filled"
          : update.event === "canceled"
            ? "canceled"
            : update.event === "expired"
              ? "expired"
              : update.event === "rejected"
                ? "rejected"
                : mapBrokerStatus(update.order.status),
    brokerOrderId: update.order.id,
    clientOrderId: update.order.clientOrderId,
    brokerStatus: update.order.status,
    order: update.order,
    message: buildExecutionMessage(update.order),
    tradeUpdates: duplicate ? existing : [...existing, update]
  };
}

export function parseTradeUpdateMessage(raw: unknown): AlpacaTradeUpdate | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const envelope = raw as Record<string, unknown>;
  const orderRaw =
    envelope.data && typeof envelope.data === "object"
      ? ((envelope.data as Record<string, unknown>).order as Record<string, unknown> | undefined)
      : undefined;

  if (!orderRaw) {
    return null;
  }

  return AlpacaTradeUpdateSchema.parse({
    event:
      envelope.data && typeof envelope.data === "object"
        ? String((envelope.data as Record<string, unknown>).event ?? "unknown")
        : "unknown",
    executionId:
      envelope.data && typeof envelope.data === "object"
        ? ((envelope.data as Record<string, unknown>).execution_id as string | undefined) ?? null
        : null,
    timestamp:
      envelope.data && typeof envelope.data === "object"
        ? ((envelope.data as Record<string, unknown>).timestamp as string | undefined) ?? null
        : null,
    price:
      envelope.data && typeof envelope.data === "object"
        ? Number((envelope.data as Record<string, unknown>).price ?? NaN) || null
        : null,
    qty:
      envelope.data && typeof envelope.data === "object"
        ? Number((envelope.data as Record<string, unknown>).qty ?? NaN) || null
        : null,
    positionQty:
      envelope.data && typeof envelope.data === "object"
        ? Number((envelope.data as Record<string, unknown>).position_qty ?? NaN) || null
        : null,
    order: mapOrderSnapshotFromAny(orderRaw),
    raw
  });
}

export async function executeOrder(
  input: ExecuteOrderInput,
  options?: ExecuteOptions
): Promise<ExecutionResult> {
  if (input.orderPlan.action === "no_trade") {
    return {
      provider: "simulated",
      status: "simulated",
      brokerOrderId: null,
      clientOrderId: null,
      requestId: null,
      brokerStatus: null,
      message: "Short opportunity rejected before execution; no order was submitted.",
      tradeUpdates: [],
      submittedPayload: null,
      raw: input.orderPlan
    };
  }

  return submitAlpaca(input, options);
}
