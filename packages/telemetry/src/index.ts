import { randomUUID } from "node:crypto";
import {
  appendPortfolioSnapshot,
  getRun,
  listAgentMetrics,
  listLatestPositionSnapshots,
  listPortfolioSnapshots,
  listRunMetrics,
  listRuns,
  listTradeActivities,
  replaceAgentMetrics,
  replacePositionSnapshots,
  upsertRunMetric,
  upsertTradeActivities
} from "@mvp/db";
import {
  getAlpacaAccountSnapshot,
  listAlpacaFillActivities,
  listAlpacaPositions
} from "@mvp/data";
import type {
  AgentMetric,
  AgentName,
  AgentSummary,
  AlpacaTradeActivity,
  ObservabilityOverview,
  PortfolioSnapshot,
  PositionSnapshot,
  RunMetric,
  SymbolPerformance,
  TradingRun
} from "@mvp/domain";
import { ObservabilityOverviewSchema } from "@mvp/domain";

const EPSILON = 1e-9;
const TRADE_ACTIVITY_LIMIT = 400;

type OpenLot = {
  symbol: string;
  side: "long" | "short";
  qtyRemaining: number;
  price: number;
  runId: string | null;
  openedAt: string;
};

type RunHistoryState = {
  openedQty: number;
  entryNotionalUsd: number;
  remainingQty: number;
  realizedPnlUsd: number;
  closedAt: string | null;
};

type RealizedEvent = {
  at: string;
  symbol: string;
  realizedPnlUsd: number;
  runId: string | null;
};

function findLastFilledAvgPrice(run: TradingRun): number | null {
  const updates = run.executionResult?.tradeUpdates ?? [];
  for (let index = updates.length - 1; index >= 0; index -= 1) {
    const value = updates[index]?.order.filledAvgPrice;
    if (value != null) {
      return value;
    }
  }
  return null;
}

function parseIso(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function diffMs(later: string | null | undefined, earlier: string | null | undefined): number | null {
  const laterMs = parseIso(later);
  const earlierMs = parseIso(earlier);
  if (laterMs == null || earlierMs == null || laterMs < earlierMs) {
    return null;
  }
  return Math.round(laterMs - earlierMs);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function round(value: number | null | undefined, decimals = 2): number | null {
  if (value == null || !Number.isFinite(value)) {
    return null;
  }
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function findStatusTimestamp(run: TradingRun, status: string) {
  const event = run.auditEvents.find(
    (entry) =>
      entry.stage === "status" &&
      typeof entry.payload === "object" &&
      entry.payload !== null &&
      "status" in entry.payload &&
      (entry.payload as { status?: unknown }).status === status
  );
  return event?.at ?? null;
}

function getRunHistoryState(
  states: Map<string, RunHistoryState>,
  runId: string
): RunHistoryState {
  const existing = states.get(runId);
  if (existing) {
    return existing;
  }

  const next: RunHistoryState = {
    openedQty: 0,
    entryNotionalUsd: 0,
    remainingQty: 0,
    realizedPnlUsd: 0,
    closedAt: null
  };
  states.set(runId, next);
  return next;
}

function resolveFallbackEntryPrice(run: TradingRun): number | null {
  return (
    run.executionResult?.order?.filledAvgPrice ??
    findLastFilledAvgPrice(run) ??
    run.orderPlan?.limitPrice ??
    run.evidencePack?.latestPrice ??
    null
  );
}

function resolveFilledAvgPrice(run: TradingRun, entryPrice: number | null): number | null {
  return run.executionResult?.order?.filledAvgPrice ?? findLastFilledAvgPrice(run) ?? entryPrice;
}

function resolveLatestPrice(
  run: TradingRun,
  latestPositions: Map<string, PositionSnapshot>
): number | null {
  return latestPositions.get(run.tradeIntent?.selectedSymbol ?? run.signal.symbol)?.currentPrice ?? null;
}

function computeDirectionalPnl(
  side: "buy" | "sell",
  qty: number,
  entryPrice: number | null,
  latestPrice: number | null
) {
  if (entryPrice == null || latestPrice == null || entryPrice <= 0 || qty <= 0) {
    return null;
  }

  const direction = side === "buy" ? 1 : -1;
  return round(qty * (latestPrice - entryPrice) * direction, 2);
}

function analyzeTradeHistory(runs: TradingRun[], activities: AlpacaTradeActivity[]) {
  const orderToRunId = new Map<string, string>();
  for (const run of runs) {
    const orderId = run.executionResult?.brokerOrderId;
    if (orderId) {
      orderToRunId.set(orderId, run.id);
    }
  }

  const lotsBySymbol = new Map<string, OpenLot[]>();
  const runHistory = new Map<string, RunHistoryState>();
  const realizedEvents: RealizedEvent[] = [];
  const lastTradeAtBySymbol = new Map<string, string>();

  const sortedActivities = [...activities].sort((left, right) => {
    const timeDiff = left.transactionTime.localeCompare(right.transactionTime);
    return timeDiff !== 0 ? timeDiff : left.id.localeCompare(right.id);
  });

  for (const activity of sortedActivities) {
    const symbolLots = lotsBySymbol.get(activity.symbol) ?? [];
    lotsBySymbol.set(activity.symbol, symbolLots);
    lastTradeAtBySymbol.set(activity.symbol, activity.transactionTime);
    const matchedRunId = activity.orderId ? orderToRunId.get(activity.orderId) ?? null : null;
    let remainingQty = activity.qty;

    const closeOppositeLots = (sideToClose: "long" | "short", pnlForMatch: (lotPrice: number) => number) => {
      while (remainingQty > EPSILON) {
        const lotIndex = symbolLots.findIndex((lot) => lot.side === sideToClose);
        if (lotIndex === -1) {
          break;
        }

        const lot = symbolLots[lotIndex];
        const matchedQty = Math.min(remainingQty, lot.qtyRemaining);
        const realizedPnlUsd = pnlForMatch(lot.price) * matchedQty;

        if (lot.runId) {
          const state = getRunHistoryState(runHistory, lot.runId);
          state.realizedPnlUsd += realizedPnlUsd;
          state.remainingQty = Math.max(0, state.remainingQty - matchedQty);
          state.closedAt = activity.transactionTime;
        }

        realizedEvents.push({
          at: activity.transactionTime,
          symbol: activity.symbol,
          realizedPnlUsd,
          runId: lot.runId
        });

        lot.qtyRemaining -= matchedQty;
        remainingQty -= matchedQty;

        if (lot.qtyRemaining <= EPSILON) {
          symbolLots.splice(lotIndex, 1);
        }
      }
    };

    if (activity.side === "buy") {
      closeOppositeLots("short", (lotPrice) => lotPrice - activity.price);

      if (remainingQty > EPSILON) {
        symbolLots.push({
          symbol: activity.symbol,
          side: "long",
          qtyRemaining: remainingQty,
          price: activity.price,
          runId: matchedRunId,
          openedAt: activity.transactionTime
        });

        if (matchedRunId) {
          const state = getRunHistoryState(runHistory, matchedRunId);
          state.openedQty += remainingQty;
          state.entryNotionalUsd += remainingQty * activity.price;
          state.remainingQty += remainingQty;
        }
      }
    } else {
      closeOppositeLots("long", (lotPrice) => activity.price - lotPrice);

      if (remainingQty > EPSILON) {
        symbolLots.push({
          symbol: activity.symbol,
          side: "short",
          qtyRemaining: remainingQty,
          price: activity.price,
          runId: matchedRunId,
          openedAt: activity.transactionTime
        });

        if (matchedRunId) {
          const state = getRunHistoryState(runHistory, matchedRunId);
          state.openedQty += remainingQty;
          state.entryNotionalUsd += remainingQty * activity.price;
          state.remainingQty += remainingQty;
        }
      }
    }
  }

  return {
    runHistory,
    realizedEvents,
    lastTradeAtBySymbol
  };
}

function buildRealizedCurve(events: RealizedEvent[]) {
  let cumulative = 0;
  const points: Array<{ at: string; cumulativeRealizedPnlUsd: number }> = [];
  const sorted = [...events].sort((left, right) => left.at.localeCompare(right.at));

  for (const event of sorted) {
    cumulative += event.realizedPnlUsd;
    const lastPoint = points.at(-1);
    const rounded = round(cumulative, 2) ?? 0;
    if (lastPoint && lastPoint.at === event.at) {
      lastPoint.cumulativeRealizedPnlUsd = rounded;
    } else {
      points.push({
        at: event.at,
        cumulativeRealizedPnlUsd: rounded
      });
    }
  }

  return points;
}

function buildRunMetric(
  run: TradingRun,
  latestPositions: Map<string, PositionSnapshot>,
  runHistory: Map<string, RunHistoryState>
): RunMetric {
  const history = runHistory.get(run.id);
  const entryPrice =
    history && history.openedQty > EPSILON
      ? round(history.entryNotionalUsd / history.openedQty, 4)
      : resolveFallbackEntryPrice(run);
  const filledAvgPrice = resolveFilledAvgPrice(run, entryPrice);
  const latestPrice = resolveLatestPrice(run, latestPositions);
  const finalNotionalUsd = run.riskDecision?.finalNotionalUsd ?? run.orderPlan?.notionalUsd ?? null;
  const decisionLatencyMs = diffMs(findStatusTimestamp(run, "risk_review"), run.createdAt);
  const approvalLatencyMs = diffMs(
    run.approvalEvents.find((event) => event.action === "approved")?.at ?? null,
    findStatusTimestamp(run, "awaiting_approval")
  );
  const fillLatencyMs = diffMs(
    run.executionResult?.order?.filledAt ?? null,
    findStatusTimestamp(run, "executing") ?? run.createdAt
  );
  const referencePrice =
    run.orderPlan?.limitPrice ??
    run.evidencePack?.quote?.askPrice ??
    run.evidencePack?.quote?.lastTradePrice ??
    run.evidencePack?.latestPrice ??
    null;
  const directionalSide = run.orderPlan?.side ?? run.signal.side;
  const slippageBps =
    filledAvgPrice != null && referencePrice != null && referencePrice > 0
      ? round(
          ((directionalSide === "buy"
            ? filledAvgPrice - referencePrice
            : referencePrice - filledAvgPrice) /
            referencePrice) *
            10000,
          2
        )
      : null;

  const isClosed =
    history != null && history.openedQty > EPSILON && history.remainingQty <= EPSILON;
  const realizedPnlUsd =
    history != null && (Math.abs(history.realizedPnlUsd) > EPSILON || isClosed)
      ? round(history.realizedPnlUsd, 2)
      : null;
  const remainingQty = history?.remainingQty ?? 0;
  const fallbackQty =
    finalNotionalUsd != null && entryPrice != null && entryPrice > 0
      ? finalNotionalUsd / entryPrice
      : 0;
  const effectiveQty = history?.openedQty != null && history.openedQty > EPSILON ? remainingQty : fallbackQty;
  const unrealizedPnlUsd = isClosed
    ? 0
    : computeDirectionalPnl(directionalSide, effectiveQty, entryPrice, latestPrice);
  const win = isClosed && realizedPnlUsd != null ? realizedPnlUsd > 0 : null;

  return {
    runId: run.id,
    symbol: run.tradeIntent?.selectedSymbol ?? run.signal.symbol,
    side: run.orderPlan?.action ?? run.signal.side,
    mode: run.signal.mode,
    status: run.status,
    brokerStatus: run.executionResult?.brokerStatus ?? null,
    requestedNotionalUsd: run.signal.notionalUsd,
    finalNotionalUsd,
    latestPrice,
    entryPrice,
    filledAvgPrice,
    unrealizedPnlUsd,
    realizedPnlUsd,
    slippageBps,
    decisionLatencyMs,
    approvalLatencyMs,
    fillLatencyMs,
    isClosed,
    closedAt: isClosed ? history?.closedAt ?? null : null,
    win,
    updatedAt: new Date().toISOString()
  };
}

function verdictFromPnl(value: number | null) {
  if (value == null) {
    return "pending" as const;
  }
  if (value > 0.5) {
    return "positive" as const;
  }
  if (value < -0.5) {
    return "negative" as const;
  }
  return "neutral" as const;
}

function scoreFromPnl(value: number | null, notionalUsd: number, confidence = 0.5) {
  if (value == null || notionalUsd <= 0) {
    return 0;
  }
  const normalized = clamp(value / Math.max(notionalUsd * 0.02, 1), -1, 1);
  return Number((normalized * clamp(confidence, 0, 1)).toFixed(3));
}

function buildAgentMetrics(run: TradingRun, metric: RunMetric): AgentMetric[] {
  const now = new Date().toISOString();
  const notionalUsd = metric.finalNotionalUsd ?? metric.requestedNotionalUsd;
  const evaluationPnl = metric.isClosed ? metric.realizedPnlUsd : metric.unrealizedPnlUsd;
  const scoutPnl = evaluationPnl;
  const thesisPnl = evaluationPnl;
  const adversaryPnl = evaluationPnl == null ? null : round(-evaluationPnl, 2);
  const decisionPnl = evaluationPnl;
  const baseConfidence = run.orderPlan?.confidence ?? run.tradeIntent?.confidence ?? 0.5;
  const decisionConfidence = run.orderPlan?.confidence ?? baseConfidence;
  const riskPnl =
    run.riskDecision?.blocked || run.status === "rejected" ? null : decisionPnl;

  const rows: Array<{
    agentName: AgentName;
    agentRole: string;
    stance: string;
    confidence: number | null;
    attributedPnlUsd: number | null;
    note: string | null;
    win: boolean | null;
  }> = [
    {
      agentName: "scout",
      agentRole: "short scout",
      stance: run.tradeIntent?.selectedSymbol ?? run.signal.symbol,
      confidence: baseConfidence,
      attributedPnlUsd: scoutPnl,
      note: metric.isClosed
        ? "Evaluated on whether the selected short candidate closed with positive realized short P&L."
        : "Evaluated on current mark-to-market performance of the selected short candidate.",
      win: metric.isClosed && scoutPnl != null ? scoutPnl > 0 : null
    },
    {
      agentName: "thesis",
      agentRole: "short thesis",
      stance: "short",
      confidence: baseConfidence,
      attributedPnlUsd: thesisPnl,
      note: metric.isClosed
        ? "Evaluated on realized round-trip P&L for the short thesis."
        : "Evaluated on current mark-to-market direction for the open short thesis.",
      win: metric.isClosed && thesisPnl != null ? thesisPnl > 0 : null
    },
    {
      agentName: "adversary",
      agentRole: "squeeze adversary",
      stance: "avoid short",
      confidence: Math.max(0.35, 1 - baseConfidence / 2),
      attributedPnlUsd: adversaryPnl,
      note: metric.isClosed
        ? "Evaluated inversely against the final short trade outcome."
        : "Evaluated inversely against the current short run mark-to-market.",
      win: metric.isClosed && adversaryPnl != null ? adversaryPnl > 0 : null
    },
    {
      agentName: "decision",
      agentRole: "short entry plan",
      stance: run.orderPlan?.action ?? "sell_to_open",
      confidence: decisionConfidence,
      attributedPnlUsd: decisionPnl,
      note: metric.isClosed
        ? "Evaluated on realized P&L attributed to the run that opened the short."
        : "Evaluated on the current unrealized P&L of the open short run.",
      win: metric.isClosed && decisionPnl != null ? decisionPnl > 0 : null
    },
    {
      agentName: "risk",
      agentRole: "short policy gate",
      stance: run.riskDecision?.blocked || run.status === "rejected" ? "block" : "approve",
      confidence: 1,
      attributedPnlUsd: riskPnl,
      note: metric.isClosed
        ? "Evaluated by whether the risk engine approved a short that later closed green."
        : "Pending until the short trade closes or remains blocked.",
      win: metric.isClosed && riskPnl != null ? riskPnl > 0 : null
    }
  ];

  return rows.map((row) => ({
    runId: run.id,
    agentName: row.agentName,
    agentRole: row.agentRole,
    symbol: run.tradeIntent?.selectedSymbol ?? run.signal.symbol,
    side: run.orderPlan?.action ?? run.signal.side,
    stance: row.stance,
    confidence: row.confidence,
    score: scoreFromPnl(row.attributedPnlUsd, notionalUsd, row.confidence ?? 0.5),
    attributedPnlUsd: row.attributedPnlUsd,
    verdict: verdictFromPnl(row.attributedPnlUsd),
    closedRun: metric.isClosed,
    win: row.win,
    note: row.note,
    updatedAt: now
  }));
}

function summarizeAgents(metrics: AgentMetric[]): AgentSummary[] {
  const buckets = new Map<
    AgentName,
    {
      totalScore: number;
      count: number;
      totalAttributedPnlUsd: number;
      positiveRuns: number;
      negativeRuns: number;
      pendingRuns: number;
      closedRuns: number;
      wins: number;
      losses: number;
      breakevenRuns: number;
      lastUpdatedAt: string | null;
    }
  >();

  for (const metric of metrics) {
    const current =
      buckets.get(metric.agentName) ??
      {
        totalScore: 0,
        count: 0,
        totalAttributedPnlUsd: 0,
        positiveRuns: 0,
        negativeRuns: 0,
        pendingRuns: 0,
        closedRuns: 0,
        wins: 0,
        losses: 0,
        breakevenRuns: 0,
        lastUpdatedAt: null
      };

    current.totalScore += metric.score;
    current.count += 1;
    current.totalAttributedPnlUsd += metric.attributedPnlUsd ?? 0;
    if (metric.verdict === "positive") current.positiveRuns += 1;
    if (metric.verdict === "negative") current.negativeRuns += 1;
    if (metric.verdict === "pending") current.pendingRuns += 1;
    if (metric.closedRun) {
      current.closedRuns += 1;
      if (metric.attributedPnlUsd != null && Math.abs(metric.attributedPnlUsd) <= EPSILON) {
        current.breakevenRuns += 1;
      } else if (metric.win) {
        current.wins += 1;
      } else {
        current.losses += 1;
      }
    }
    current.lastUpdatedAt =
      current.lastUpdatedAt == null || metric.updatedAt > current.lastUpdatedAt
        ? metric.updatedAt
        : current.lastUpdatedAt;
    buckets.set(metric.agentName, current);
  }

  return (["scout", "thesis", "adversary", "decision", "risk"] as AgentName[]).map(
    (agentName) => {
    const current =
      buckets.get(agentName) ??
      {
        totalScore: 0,
        count: 0,
        totalAttributedPnlUsd: 0,
        positiveRuns: 0,
        negativeRuns: 0,
        pendingRuns: 0,
        closedRuns: 0,
        wins: 0,
        losses: 0,
        breakevenRuns: 0,
        lastUpdatedAt: null
      };

    return {
      agentName,
      avgScore: current.count === 0 ? 0 : Number((current.totalScore / current.count).toFixed(3)),
      totalAttributedPnlUsd: round(current.totalAttributedPnlUsd, 2) ?? 0,
      closedRuns: current.closedRuns,
      wins: current.wins,
      losses: current.losses,
      breakevenRuns: current.breakevenRuns,
      winRatePct:
        current.closedRuns === 0 ? null : round((current.wins / current.closedRuns) * 100, 2),
      positiveRuns: current.positiveRuns,
      negativeRuns: current.negativeRuns,
      pendingRuns: current.pendingRuns,
      lastUpdatedAt: current.lastUpdatedAt
    };
    }
  );
}

function buildSymbolPerformance(
  runMetrics: RunMetric[],
  latestPositions: PositionSnapshot[],
  lastTradeAtBySymbol: Map<string, string>
): SymbolPerformance[] {
  const buckets = new Map<
    string,
    {
      totalRuns: number;
      closedRuns: number;
      wins: number;
      losses: number;
      realizedPnlUsd: number;
      unrealizedPnlUsd: number;
      lastTradeAt: string | null;
    }
  >();

  for (const metric of runMetrics) {
    const current =
      buckets.get(metric.symbol) ??
      {
        totalRuns: 0,
        closedRuns: 0,
        wins: 0,
        losses: 0,
        realizedPnlUsd: 0,
        unrealizedPnlUsd: 0,
        lastTradeAt: lastTradeAtBySymbol.get(metric.symbol) ?? null
      };

    current.totalRuns += 1;
    current.realizedPnlUsd += metric.realizedPnlUsd ?? 0;
    if (metric.isClosed) {
      current.closedRuns += 1;
      if (metric.win) {
        current.wins += 1;
      } else if ((metric.realizedPnlUsd ?? 0) < -EPSILON) {
        current.losses += 1;
      }
    }
    current.lastTradeAt =
      current.lastTradeAt == null
        ? lastTradeAtBySymbol.get(metric.symbol) ?? null
        : current.lastTradeAt;
    buckets.set(metric.symbol, current);
  }

  for (const position of latestPositions) {
    const current =
      buckets.get(position.symbol) ??
      {
        totalRuns: 0,
        closedRuns: 0,
        wins: 0,
        losses: 0,
        realizedPnlUsd: 0,
        unrealizedPnlUsd: 0,
        lastTradeAt: lastTradeAtBySymbol.get(position.symbol) ?? null
      };

    current.unrealizedPnlUsd = position.unrealizedPnlUsd ?? 0;
    buckets.set(position.symbol, current);
  }

  return Array.from(buckets.entries())
    .map(([symbol, current]) => ({
      symbol,
      totalRuns: current.totalRuns,
      closedRuns: current.closedRuns,
      wins: current.wins,
      losses: current.losses,
      winRatePct:
        current.closedRuns === 0 ? null : round((current.wins / current.closedRuns) * 100, 2),
      realizedPnlUsd: round(current.realizedPnlUsd, 2) ?? 0,
      unrealizedPnlUsd: round(current.unrealizedPnlUsd, 2) ?? 0,
      totalPnlUsd: round(current.realizedPnlUsd + current.unrealizedPnlUsd, 2) ?? 0,
      lastTradeAt: current.lastTradeAt
    }))
    .sort((left, right) => {
      if (right.totalPnlUsd !== left.totalPnlUsd) {
        return right.totalPnlUsd - left.totalPnlUsd;
      }
      return left.symbol.localeCompare(right.symbol);
    });
}

export async function captureBrokerObservabilitySnapshot() {
  const [account, positions, activities] = await Promise.all([
    getAlpacaAccountSnapshot(),
    listAlpacaPositions(),
    listAlpacaFillActivities(TRADE_ACTIVITY_LIMIT)
  ]);

  if (!account) {
    return null;
  }

  const at = new Date().toISOString();
  const portfolioSnapshot: PortfolioSnapshot = {
    id: randomUUID(),
    at,
    source: "worker",
    equity: account.equity,
    portfolioValue: account.portfolioValue,
    cash: account.cash,
    buyingPower: account.buyingPower,
    longMarketValue: account.longMarketValue,
    shortMarketValue: account.shortMarketValue,
    unrealizedPnlUsd: round(
      positions.reduce((sum, position) => sum + (position.unrealizedPl ?? 0), 0),
      2
    ) ?? 0,
    positionCount: positions.length
  };

  const positionSnapshots: PositionSnapshot[] = positions.map((position) => ({
    id: randomUUID(),
    at,
    symbol: position.symbol,
    side: position.side,
    qty: position.qty,
    avgEntryPrice: position.avgEntryPrice,
    currentPrice: position.currentPrice,
    marketValue: position.marketValue,
    unrealizedPnlUsd: position.unrealizedPl,
    unrealizedPnlPercent: position.unrealizedPlPercent
  }));

  await appendPortfolioSnapshot(portfolioSnapshot);
  await replacePositionSnapshots(at, positionSnapshots);
  await upsertTradeActivities(activities);

  return {
    portfolioSnapshot,
    positionSnapshots,
    tradeActivityCount: activities.length
  };
}

export async function refreshRunTelemetry(runId: string) {
  const run = await getRun(runId);
  if (!run) {
    return null;
  }

  const [latestPositions, tradeActivities] = await Promise.all([
    listLatestPositionSnapshots(),
    listTradeActivities(TRADE_ACTIVITY_LIMIT)
  ]);
  const latestPositionsMap = new Map(latestPositions.map((position) => [position.symbol, position]));
  const tradeHistory = analyzeTradeHistory([run], tradeActivities);
  const metric = buildRunMetric(run, latestPositionsMap, tradeHistory.runHistory);
  const agentMetrics = buildAgentMetrics(run, metric);

  await upsertRunMetric(metric);
  await replaceAgentMetrics(runId, agentMetrics);

  return { metric, agentMetrics };
}

export async function refreshAllRunTelemetry() {
  const [runs, latestPositions, tradeActivities] = await Promise.all([
    listRuns(),
    listLatestPositionSnapshots(),
    listTradeActivities(TRADE_ACTIVITY_LIMIT)
  ]);
  const latestPositionsMap = new Map(latestPositions.map((position) => [position.symbol, position]));
  const tradeHistory = analyzeTradeHistory(runs, tradeActivities);

  const results: Array<{ metric: RunMetric; agentMetrics: AgentMetric[] }> = [];
  for (const run of runs) {
    const metric = buildRunMetric(run, latestPositionsMap, tradeHistory.runHistory);
    const agentMetrics = buildAgentMetrics(run, metric);
    await upsertRunMetric(metric);
    await replaceAgentMetrics(run.id, agentMetrics);
    results.push({ metric, agentMetrics });
  }

  return results;
}

export async function getObservabilityOverview(): Promise<ObservabilityOverview> {
  const [runs, portfolioSnapshots, latestPositions, recentRunMetrics, agentMetrics, tradeActivities] =
    await Promise.all([
      listRuns(),
      listPortfolioSnapshots(80),
      listLatestPositionSnapshots(),
      listRunMetrics(80),
      listAgentMetrics(),
      listTradeActivities(TRADE_ACTIVITY_LIMIT)
    ]);

  const tradeHistory = analyzeTradeHistory(runs, tradeActivities);
  const realizedCurve = buildRealizedCurve(tradeHistory.realizedEvents);
  const symbolPerformance = buildSymbolPerformance(
    recentRunMetrics,
    latestPositions,
    tradeHistory.lastTradeAtBySymbol
  );
  const latestPortfolio = portfolioSnapshots.at(-1) ?? null;
  const firstPortfolio = portfolioSnapshots[0] ?? null;
  const equityChangeUsd =
    latestPortfolio && firstPortfolio ? round(latestPortfolio.equity - firstPortfolio.equity, 2) : null;
  const equityChangePct =
    latestPortfolio && firstPortfolio && firstPortfolio.equity !== 0
      ? round(((latestPortfolio.equity - firstPortfolio.equity) / firstPortfolio.equity) * 100, 2)
      : null;
  const totalRealizedPnlUsd =
    realizedCurve.length === 0 ? 0 : realizedCurve.at(-1)?.cumulativeRealizedPnlUsd ?? 0;
  const closedRuns = recentRunMetrics.filter((metric) => metric.isClosed);
  const closedRunWins = closedRuns.filter((metric) => metric.win).length;

  const summary = {
    equity: latestPortfolio?.equity ?? null,
    portfolioValue: latestPortfolio?.portfolioValue ?? null,
    cash: latestPortfolio?.cash ?? null,
    buyingPower: latestPortfolio?.buyingPower ?? null,
    openPositionCount: latestPositions.length,
    totalUnrealizedPnlUsd:
      round(latestPositions.reduce((sum, position) => sum + (position.unrealizedPnlUsd ?? 0), 0), 2) ?? 0,
    totalRealizedPnlUsd,
    totalNetPnlUsd:
      round(
        totalRealizedPnlUsd +
          latestPositions.reduce((sum, position) => sum + (position.unrealizedPnlUsd ?? 0), 0),
        2
      ) ?? 0,
    equityChangeUsd,
    equityChangePct,
    closedRunCount: closedRuns.length,
    closedRunWinRatePct:
      closedRuns.length === 0 ? null : round((closedRunWins / closedRuns.length) * 100, 2),
    queuedRuns: runs.filter((run) => run.status === "queued" || run.status === "researching").length,
    awaitingApprovalRuns: runs.filter((run) => run.status === "awaiting_approval").length,
    executingRuns: runs.filter((run) => run.status === "executing").length,
    completedRuns: runs.filter((run) => run.status === "completed").length,
    rejectedRuns: runs.filter((run) => run.status === "rejected" || run.status === "failed").length
  };

  return ObservabilityOverviewSchema.parse({
    generatedAt: new Date().toISOString(),
    summary,
    equityCurve: portfolioSnapshots.map((snapshot) => ({
      at: snapshot.at,
      equity: snapshot.equity,
      portfolioValue: snapshot.portfolioValue,
      unrealizedPnlUsd: snapshot.unrealizedPnlUsd
    })),
    realizedCurve,
    latestPositions,
    recentRunMetrics: recentRunMetrics.slice(0, 12),
    agentSummary: summarizeAgents(agentMetrics),
    symbolPerformance
  });
}
