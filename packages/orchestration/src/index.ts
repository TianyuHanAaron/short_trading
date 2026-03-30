import {
  appConfig,
  getAutoEntryPolicy,
  resolveAutoEntryExecutionMode
} from "@mvp/config";
import {
  buildShortCase,
  buildSqueezeRiskCase,
  extractTradeIntent,
  proposeOrderPlan
} from "@mvp/agents";
import {
  appendAudit,
  createRun,
  getRun,
  listRuns,
  updateRun,
  updateStatus
} from "@mvp/db";
import {
  collectEvidence,
  getAlpacaClock,
  getAlpacaPosition,
  listOpenAlpacaOrders
} from "@mvp/data";
import {
  type ExecutionResult,
  type OrderPlan,
  type SignalInput,
  SignalInputSchema,
  type ShortScan,
  type ShortScanCandidate,
  type TradingRun
} from "@mvp/domain";
import { evaluateRisk } from "@mvp/risk";
import { refreshRunTelemetry } from "@mvp/telemetry";
import { approveRun, rejectRun } from "./approval";

const ACTIVE_RUN_STATUSES = new Set([
  "queued",
  "researching",
  "risk_review",
  "awaiting_approval",
  "approved",
  "executing"
]);

function humanizeSetup(setupType: ShortScanCandidate["setupType"]) {
  return setupType.replaceAll("_", " ");
}

function buildAutoEntryThesis(scan: ShortScan, candidate: ShortScanCandidate) {
  const reasons =
    candidate.reasons.slice(0, 2).join(" ") ||
    "Borrow eligibility, spread quality, and bearish price structure currently support a recheck for short entry.";
  return [
    `Auto-entry candidate ${candidate.symbol} screened as ${humanizeSetup(candidate.setupType)} with score ${candidate.score.toFixed(2)}.`,
    reasons,
    `This candidate was promoted from scan ${scan.id} in ${scan.marketDataFeed.toUpperCase()} feed mode for bounded execution.`
  ].join(" ");
}

function isAutoEntryCandidateEligible(
  scan: ShortScan,
  candidate: ShortScanCandidate,
  policy: Awaited<ReturnType<typeof getAutoEntryPolicy>>
) {
  if (scan.status !== "completed") {
    return false;
  }

  if (candidate.score < policy.minScore) {
    return false;
  }

  if (policy.requireReadyCandidates && candidate.entryReadiness !== "ready") {
    return false;
  }

  if (!candidate.shortable || !candidate.easyToBorrow) {
    return false;
  }

  return true;
}

async function hasBrokerConflictForAutoEntry(symbol: string) {
  const [position, openOrders] = await Promise.all([
    getAlpacaPosition(symbol),
    listOpenAlpacaOrders(symbol)
  ]);

  return {
    hasPosition: position != null && Math.abs(position.qty) > 0,
    hasOpenOrders: openOrders.length > 0
  };
}

export async function createAutoEntryRunsFromScan(scan: ShortScan) {
  const autoEntryPolicy = await getAutoEntryPolicy();

  if (autoEntryPolicy.mode === "disabled") {
    return [] as TradingRun[];
  }

  const executionMode = resolveAutoEntryExecutionMode(autoEntryPolicy.mode);
  if (!executionMode) {
    return [] as TradingRun[];
  }

  if (autoEntryPolicy.requireMarketOpen) {
    const clock = await getAlpacaClock();
    if (!clock?.isOpen) {
      return [] as TradingRun[];
    }
  }

  const candidates = scan.topCandidates.filter((candidate) =>
    isAutoEntryCandidateEligible(scan, candidate, autoEntryPolicy)
  );

  if (candidates.length === 0) {
    return [] as TradingRun[];
  }

  const existingRuns = await listRuns();
  const createdRuns: TradingRun[] = [];

  for (const candidate of candidates.slice(0, autoEntryPolicy.maxCandidatesPerScan)) {
    const conflictingActiveRun = existingRuns.find(
      (run) =>
        (run.tradeIntent?.selectedSymbol ?? run.signal.symbol) === candidate.symbol &&
        ACTIVE_RUN_STATUSES.has(run.status)
    );

    if (conflictingActiveRun) {
      continue;
    }

    const recentAutoRun = existingRuns.find(
      (run) =>
      (run.tradeIntent?.selectedSymbol ?? run.signal.symbol) === candidate.symbol &&
        run.signal.origin === "auto_entry" &&
        Date.now() - Date.parse(run.createdAt) < autoEntryPolicy.cooldownMinutes * 60_000
    );

    if (recentAutoRun) {
      continue;
    }

    const brokerConflict = await hasBrokerConflictForAutoEntry(candidate.symbol);
    if (brokerConflict.hasPosition || brokerConflict.hasOpenOrders) {
      continue;
    }

    const universeSymbols = scan.topCandidates
      .slice(0, Math.max(1, autoEntryPolicy.universeSize))
      .map((entry) => entry.symbol);

    const signal = SignalInputSchema.parse({
      symbol: candidate.symbol,
      workflow: "open_short",
      origin: "auto_entry",
      approvalStrategy: autoEntryPolicy.mode === "live_auto" ? "policy" : "manual",
      sourceScanId: scan.id,
      sourceCandidateRank: candidate.rank,
      side: "sell",
      focus: "short",
      thesis: buildAutoEntryThesis(scan, candidate),
      notionalUsd: Math.min(autoEntryPolicy.notionalUsd, appConfig.maxOrderNotionalUsd),
      horizon: autoEntryPolicy.horizon,
      mode: executionMode,
      setupPreference:
        autoEntryPolicy.setupPreference === "auto"
          ? candidate.setupType
          : autoEntryPolicy.setupPreference,
      latencyProfile: autoEntryPolicy.latencyProfile,
      maxSpreadBps: autoEntryPolicy.maxSpreadBps,
      maxQuoteAgeMs: appConfig.maxShortQuoteAgeMs,
      universeSymbols
    });

    const run = await createRun(signal);
    await appendAudit(run.id, "auto_entry", "Run was created automatically from a ranked short scan candidate.", {
      source: "scheduled_scan",
      scanId: scan.id,
      candidate: {
        symbol: candidate.symbol,
        rank: candidate.rank,
        score: candidate.score,
        entryReadiness: candidate.entryReadiness,
        setupType: candidate.setupType
      },
      autoEntryMode: autoEntryPolicy.mode
    });

    const hydrated = await getRun(run.id);
    if (hydrated) {
      createdRuns.push(hydrated);
    }
  }

  return createdRuns;
}

async function runExecution(
  runId: string,
  signal: SignalInput,
  orderPlan: OrderPlan,
  evidencePack: NonNullable<Awaited<ReturnType<typeof collectEvidence>>>
) {
  const { executeOrder } = await import("@mvp/execution");
  return executeOrder({ signal, orderPlan, evidencePack }, { runId });
}

async function reconcileExecution(executionResult: ExecutionResult) {
  const { reconcileExecutionResult } = await import("@mvp/execution");
  return reconcileExecutionResult(executionResult);
}

async function cancelExecution(executionResult: ExecutionResult) {
  const { cancelExecutionOrder } = await import("@mvp/execution");
  return cancelExecutionOrder(executionResult);
}

async function replaceExecution(
  input: {
    executionResult: ExecutionResult;
    signal: SignalInput;
    orderPlan: OrderPlan;
    evidencePack: NonNullable<Awaited<ReturnType<typeof collectEvidence>>>;
    runId: string;
  }
) {
  const { replaceExecutionOrder } = await import("@mvp/execution");
  return replaceExecutionOrder(input);
}

async function parseTradeUpdate(raw: unknown) {
  const { parseTradeUpdateMessage } = await import("@mvp/execution");
  return parseTradeUpdateMessage(raw);
}

async function mergeTradeUpdate(result: ExecutionResult, raw: unknown) {
  const update = await parseTradeUpdate(raw);
  if (!update) {
    return result;
  }

  const { applyTradeUpdate } = await import("@mvp/execution");
  return applyTradeUpdate(result, update);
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

  if (
    executionResult.status === "failed" ||
    executionResult.status === "expired"
  ) {
    await updateStatus(runId, "failed", executionResult.message);
    await refreshRunTelemetry(runId);
    return getRun(runId);
  }

  await updateStatus(runId, "executing", executionResult.message);
  await refreshRunTelemetry(runId);
  return getRun(runId);
}

export async function processRun(runId: string) {
  const run = await getRun(runId);
  if (!run) {
    throw new Error(`Run ${runId} not found`);
  }

  if (run.status !== "queued") {
    return run;
  }

  await updateStatus(runId, "researching", "Worker started research phase.");
  const initialEvidencePack = await collectEvidence(run.signal);
  const tradeIntent = await extractTradeIntent(run.signal, initialEvidencePack);
  await appendAudit(runId, "scout", "Short-opportunity intent extracted.", tradeIntent);

  const evidencePack =
    tradeIntent.selectedSymbol === run.signal.symbol
      ? initialEvidencePack
      : await collectEvidence(run.signal, tradeIntent.selectedSymbol);

  await updateRun(runId, { tradeIntent, evidencePack });
  await appendAudit(runId, "data", "Evidence pack collected.", evidencePack);

  const bullCase = await buildShortCase(tradeIntent, evidencePack);
  const bearCase = await buildSqueezeRiskCase(tradeIntent, evidencePack);
  await updateRun(runId, { bullCase, bearCase });
  await appendAudit(runId, "debate", "Short thesis and squeeze adversary cases generated.", {
    shortCase: bullCase,
    squeezeRiskCase: bearCase
  });

  const proposedOrderPlan = await proposeOrderPlan(tradeIntent, evidencePack, bullCase, bearCase);
  const orderPlan: OrderPlan = {
    ...proposedOrderPlan,
    limitPrice: proposedOrderPlan.limitPrice ?? null,
    extendedHours: proposedOrderPlan.extendedHours ?? false
  };
  const riskDecision = evaluateRisk(run.signal, orderPlan, evidencePack);

  await updateRun(runId, {
    orderPlan: {
      ...orderPlan,
      notionalUsd: riskDecision.finalNotionalUsd || orderPlan.notionalUsd
    },
    riskDecision
  });
  await updateStatus(runId, "risk_review", "Risk review completed.");

  if (riskDecision.blocked || !riskDecision.approved) {
    await updateStatus(
      runId,
      "rejected",
      riskDecision.executionAction === "no_trade"
        ? "No executable short opportunity survived the research and risk gates."
        : "Risk engine rejected the short order plan."
    );
    await refreshRunTelemetry(runId);
    return getRun(runId);
  }

  if (riskDecision.requiresApproval) {
    await updateStatus(runId, "awaiting_approval", "Live order is awaiting approval.");
    await refreshRunTelemetry(runId);
    return getRun(runId);
  }

  if (run.signal.mode === "analysis") {
    return finalizeRunFromExecution(runId, {
      provider: "simulated",
      status: "simulated",
      brokerOrderId: null,
      clientOrderId: null,
      requestId: null,
      brokerStatus: null,
      message: "Analysis-only run completed without broker execution.",
      tradeUpdates: [],
      submittedPayload: null
    });
  }

  const executionResult = await runExecution(
    runId,
    run.signal,
    {
      ...orderPlan,
      notionalUsd: riskDecision.finalNotionalUsd
    },
    evidencePack
  );

  return finalizeRunFromExecution(runId, executionResult);
}

export { approveRun, rejectRun };

export async function resumeApprovedRun(runId: string) {
  const run = await getRun(runId);
  if (!run) {
    throw new Error(`Run ${runId} not found`);
  }
  if (
    run.status !== "approved" ||
    !run.orderPlan ||
    !run.riskDecision ||
    !run.evidencePack
  ) {
    throw new Error("Run is not approved for execution.");
  }

  await updateStatus(runId, "executing", "Worker picked up the approved live order.");
  const executionResult = await runExecution(
    runId,
    run.signal,
    {
      ...run.orderPlan,
      notionalUsd: run.riskDecision.finalNotionalUsd
    },
    run.evidencePack
  );

  return finalizeRunFromExecution(runId, executionResult);
}

export async function reconcileRun(runId: string) {
  const run = await getRun(runId);
  if (!run) {
    throw new Error(`Run ${runId} not found`);
  }
  if (!run.executionResult || !["executing", "completed"].includes(run.status)) {
    return run;
  }
  if (run.executionResult.provider !== "alpaca") {
    return run;
  }

  const reconciled = await reconcileExecution(run.executionResult);
  if (JSON.stringify(reconciled) === JSON.stringify(run.executionResult)) {
    return run;
  }

  await appendAudit(runId, "broker", "Broker state reconciled from Alpaca.", {
    previousStatus: run.executionResult.brokerStatus,
    nextStatus: reconciled.brokerStatus
  });
  return finalizeRunFromExecution(runId, reconciled);
}

export async function cancelRunOrder(runId: string) {
  const run = await getRun(runId);
  if (!run?.executionResult) {
    throw new Error("Run has no execution result to cancel.");
  }
  if (run.executionResult.provider !== "alpaca") {
    throw new Error("Only Alpaca-backed runs can be canceled.");
  }

  const canceled = await cancelExecution(run.executionResult);
  await appendAudit(runId, "broker", "Cancel requested for broker order.", {
    brokerOrderId: run.executionResult.brokerOrderId
  });
  return finalizeRunFromExecution(runId, canceled);
}

export async function replaceRunOrder(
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
  if (run.executionResult.provider !== "alpaca") {
    throw new Error("Only Alpaca-backed runs can be replaced.");
  }

  const nextOrderPlan: OrderPlan = {
    ...run.orderPlan,
    notionalUsd: patch.notionalUsd ?? run.orderPlan.notionalUsd,
    limitPrice:
      patch.limitPrice === undefined ? run.orderPlan.limitPrice ?? null : patch.limitPrice,
    timeInForce: patch.timeInForce ?? run.orderPlan.timeInForce
  };
  const replaced = await replaceExecution({
    executionResult: run.executionResult,
    signal: run.signal,
    orderPlan: nextOrderPlan,
    evidencePack: run.evidencePack,
    runId
  });

  await updateRun(runId, {
    orderPlan: nextOrderPlan,
    executionResult: replaced
  });
  await appendAudit(runId, "broker", "Submitted replacement for broker order.", {
    brokerOrderId: run.executionResult.brokerOrderId,
    nextOrderPlan
  });
  await updateStatus(runId, "executing", replaced.message);
  await refreshRunTelemetry(runId);
  return getRun(runId);
}

export async function createCoverRun(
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
  await appendAudit(coverRun.id, "cover", "Created a short-cover run from an existing short workflow.", {
    sourceRunId
  });
  return getRun(coverRun.id);
}

export async function applyTradeUpdateToRun(runId: string, raw: unknown) {
  const run = await getRun(runId);
  if (!run || !run.executionResult) {
    return run;
  }

  const nextResult = await mergeTradeUpdate(run.executionResult, raw);
  if (JSON.stringify(nextResult) === JSON.stringify(run.executionResult)) {
    return run;
  }

  await appendAudit(runId, "trade_updates", "Applied Alpaca trade update.", nextResult.order);
  return finalizeRunFromExecution(runId, nextResult);
}

export async function applyTradeUpdateToMatchingRun(raw: unknown) {
  const update = await parseTradeUpdate(raw);
  if (!update) {
    return null;
  }

  const runs = await listRuns();
  const match = runs.find((run) => {
    const executionResult = run.executionResult;
    if (!executionResult) {
      return false;
    }

    return (
      executionResult.brokerOrderId === update.order.id ||
      executionResult.clientOrderId === update.order.clientOrderId
    );
  });

  if (!match) {
    return null;
  }

  return applyTradeUpdateToRun(match.id, raw);
}
