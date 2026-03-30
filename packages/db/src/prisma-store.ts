import { randomUUID } from "node:crypto";
import {
  AgentMetricSchema,
  AlpacaTradeActivitySchema,
  ApprovalEventSchema,
  AuditEventSchema,
  createAuditEvent,
  type AgentMetric,
  type AlpacaTradeActivity,
  type ApprovalAction,
  type PortfolioSnapshot,
  PortfolioSnapshotSchema,
  type PositionSnapshot,
  PositionSnapshotSchema,
  type ShortScan,
  ShortScanSchema,
  type RunMetric,
  RunMetricSchema,
  type RunStatus,
  type SignalInput,
  type TradingRun,
  TradingRunSchema,
  DebateCaseSchema,
  EvidencePackSchema,
  ExecutionResultSchema,
  OrderPlanSchema,
  RiskDecisionSchema,
  SignalInputSchema,
  TradeIntentSchema
} from "@mvp/domain";
import { Prisma } from "./generated/prisma/client";
import { getPrismaClient } from "./prisma-client";
import type { ApprovalActor, RunStore } from "./types";

function hasOwn<K extends PropertyKey>(value: object, key: K): value is Record<K, unknown> {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function parseOptionalJson<T>(value: Prisma.JsonValue | null, schema: { parse(data: unknown): T }) {
  if (value == null) {
    return undefined;
  }
  return schema.parse(value);
}

function mapRun(
  row: Prisma.TradingRunGetPayload<{
    include: { auditEvents: true; approvalEvents: true };
  }>
): TradingRun {
  return TradingRunSchema.parse({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    signal: SignalInputSchema.parse(row.signal),
    status: row.status,
    tradeIntent: parseOptionalJson(row.tradeIntent, TradeIntentSchema),
    evidencePack: parseOptionalJson(row.evidencePack, EvidencePackSchema),
    bullCase: parseOptionalJson(row.bullCase, DebateCaseSchema),
    bearCase: parseOptionalJson(row.bearCase, DebateCaseSchema),
    orderPlan: parseOptionalJson(row.orderPlan, OrderPlanSchema),
    riskDecision: parseOptionalJson(row.riskDecision, RiskDecisionSchema),
    executionResult: parseOptionalJson(row.executionResult, ExecutionResultSchema),
    auditEvents: row.auditEvents.map((event) =>
      AuditEventSchema.parse({
        at: event.createdAt.toISOString(),
        stage: event.stage,
        message: event.message,
        payload: event.payload
      })
    ),
    approvalEvents: row.approvalEvents.map((event) =>
      ApprovalEventSchema.parse({
        id: event.id,
        at: event.createdAt.toISOString(),
        actorId: event.actorId,
        actorLabel: event.actorLabel,
        action: event.action,
        note: event.note,
        payload: event.payload
      })
    )
  });
}

function serializePatch(patch: Partial<TradingRun>): Prisma.TradingRunUpdateInput {
  const data: Prisma.TradingRunUpdateInput = {};

  if (hasOwn(patch, "signal")) {
    data.signal = patch.signal as Prisma.InputJsonValue;
    data.symbol = patch.signal?.symbol;
    data.side = patch.signal?.side;
    data.mode = patch.signal?.mode;
  }
  if (hasOwn(patch, "status")) {
    data.status = patch.status;
  }
  if (hasOwn(patch, "tradeIntent")) {
    data.tradeIntent = patch.tradeIntent
      ? (patch.tradeIntent as Prisma.InputJsonValue)
      : Prisma.JsonNull;
  }
  if (hasOwn(patch, "evidencePack")) {
    data.evidencePack = patch.evidencePack
      ? (patch.evidencePack as Prisma.InputJsonValue)
      : Prisma.JsonNull;
  }
  if (hasOwn(patch, "bullCase")) {
    data.bullCase = patch.bullCase ? (patch.bullCase as Prisma.InputJsonValue) : Prisma.JsonNull;
  }
  if (hasOwn(patch, "bearCase")) {
    data.bearCase = patch.bearCase ? (patch.bearCase as Prisma.InputJsonValue) : Prisma.JsonNull;
  }
  if (hasOwn(patch, "orderPlan")) {
    data.orderPlan = patch.orderPlan
      ? (patch.orderPlan as Prisma.InputJsonValue)
      : Prisma.JsonNull;
  }
  if (hasOwn(patch, "riskDecision")) {
    data.riskDecision = patch.riskDecision
      ? (patch.riskDecision as Prisma.InputJsonValue)
      : Prisma.JsonNull;
  }
  if (hasOwn(patch, "executionResult")) {
    data.executionResult = patch.executionResult
      ? (patch.executionResult as Prisma.InputJsonValue)
      : Prisma.JsonNull;
  }

  return data;
}

async function findRunOrThrow(runId: string) {
  const prisma = getPrismaClient();
  const row = await prisma.tradingRun.findUnique({
    where: { id: runId },
    include: {
      auditEvents: { orderBy: { createdAt: "asc" } },
      approvalEvents: { orderBy: { createdAt: "asc" } }
    }
  });

  if (!row) {
    throw new Error(`Run ${runId} not found`);
  }

  return row;
}

async function createApprovalRecord(
  runId: string,
  actor: ApprovalActor,
  action: ApprovalAction,
  note?: string | null,
  payload?: unknown
) {
  const prisma = getPrismaClient();
  await prisma.approvalEvent.create({
    data: {
      id: randomUUID(),
      runId,
      actorId: actor.actorId,
      actorLabel: actor.actorLabel,
      action,
      note,
      payload: payload == null ? Prisma.JsonNull : (payload as Prisma.InputJsonValue)
    }
  });
}

function mapPortfolioSnapshot(row: {
  id: string;
  createdAt: Date;
  source: string;
  equity: number;
  portfolioValue: number;
  cash: number;
  buyingPower: number;
  longMarketValue: number | null;
  shortMarketValue: number | null;
  unrealizedPnlUsd: number;
  positionCount: number;
}): PortfolioSnapshot {
  return PortfolioSnapshotSchema.parse({
    id: row.id,
    at: row.createdAt.toISOString(),
    source: row.source,
    equity: row.equity,
    portfolioValue: row.portfolioValue,
    cash: row.cash,
    buyingPower: row.buyingPower,
    longMarketValue: row.longMarketValue,
    shortMarketValue: row.shortMarketValue,
    unrealizedPnlUsd: row.unrealizedPnlUsd,
    positionCount: row.positionCount
  });
}

function mapPositionSnapshot(row: {
  id: string;
  createdAt: Date;
  symbol: string;
  side: string | null;
  qty: number;
  avgEntryPrice: number | null;
  currentPrice: number | null;
  marketValue: number | null;
  unrealizedPnlUsd: number | null;
  unrealizedPnlPercent: number | null;
}): PositionSnapshot {
  return PositionSnapshotSchema.parse({
    id: row.id,
    at: row.createdAt.toISOString(),
    symbol: row.symbol,
    side:
      row.side === "long" || row.side === "short" ? row.side : null,
    qty: row.qty,
    avgEntryPrice: row.avgEntryPrice,
    currentPrice: row.currentPrice,
    marketValue: row.marketValue,
    unrealizedPnlUsd: row.unrealizedPnlUsd,
    unrealizedPnlPercent: row.unrealizedPnlPercent
  });
}

function mapRunMetric(row: {
  runId: string;
  symbol: string;
  side: string;
  mode: string;
  status: string;
  brokerStatus: string | null;
  requestedNotionalUsd: number;
  finalNotionalUsd: number | null;
  latestPrice: number | null;
  entryPrice: number | null;
  filledAvgPrice: number | null;
  unrealizedPnlUsd: number | null;
  realizedPnlUsd: number | null;
  slippageBps: number | null;
  decisionLatencyMs: number | null;
  approvalLatencyMs: number | null;
  fillLatencyMs: number | null;
  isClosed: boolean;
  closedAt: Date | null;
  win: boolean | null;
  updatedAt: Date;
}): RunMetric {
  return RunMetricSchema.parse({
    runId: row.runId,
    symbol: row.symbol,
    side: row.side,
    mode: row.mode,
    status: row.status,
    brokerStatus: row.brokerStatus,
    requestedNotionalUsd: row.requestedNotionalUsd,
    finalNotionalUsd: row.finalNotionalUsd,
    latestPrice: row.latestPrice,
    entryPrice: row.entryPrice,
    filledAvgPrice: row.filledAvgPrice,
    unrealizedPnlUsd: row.unrealizedPnlUsd,
    realizedPnlUsd: row.realizedPnlUsd,
    slippageBps: row.slippageBps,
    decisionLatencyMs: row.decisionLatencyMs,
    approvalLatencyMs: row.approvalLatencyMs,
    fillLatencyMs: row.fillLatencyMs,
    isClosed: row.isClosed,
    closedAt: row.closedAt?.toISOString() ?? null,
    win: row.win,
    updatedAt: row.updatedAt.toISOString()
  });
}

function mapAgentMetric(row: {
  runId: string;
  agentName: string;
  agentRole: string;
  symbol: string;
  side: string;
  stance: string;
  confidence: number | null;
  score: number;
  attributedPnlUsd: number | null;
  verdict: string;
  closedRun: boolean;
  win: boolean | null;
  note: string | null;
  updatedAt: Date;
}): AgentMetric {
  return AgentMetricSchema.parse({
    runId: row.runId,
    agentName: row.agentName,
    agentRole: row.agentRole,
    symbol: row.symbol,
    side: row.side,
    stance: row.stance,
    confidence: row.confidence,
    score: row.score,
    attributedPnlUsd: row.attributedPnlUsd,
    verdict: row.verdict,
    closedRun: row.closedRun,
    win: row.win,
    note: row.note,
    updatedAt: row.updatedAt.toISOString()
  });
}

function mapTradeActivity(row: {
  id: string;
  activityType: string;
  orderId: string | null;
  symbol: string;
  side: string;
  qty: number;
  price: number;
  cumQty: number | null;
  leavesQty: number | null;
  type: string;
  transactionTime: Date;
  raw: Prisma.JsonValue | null;
}): AlpacaTradeActivity {
  return AlpacaTradeActivitySchema.parse({
    id: row.id,
    activityType: row.activityType,
    orderId: row.orderId,
    symbol: row.symbol,
    side: row.side,
    qty: row.qty,
    price: row.price,
    cumQty: row.cumQty,
    leavesQty: row.leavesQty,
    type: row.type,
    transactionTime: row.transactionTime.toISOString(),
    raw: row.raw ?? undefined
  });
}

function mapShortScan(row: {
  payload: Prisma.JsonValue;
}): ShortScan {
  return ShortScanSchema.parse(row.payload);
}

export const prismaStore: RunStore = {
  async listRuns() {
    const prisma = getPrismaClient();
    const rows = await prisma.tradingRun.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        auditEvents: { orderBy: { createdAt: "asc" } },
        approvalEvents: { orderBy: { createdAt: "asc" } }
      }
    });
    return rows.map(mapRun);
  },

  async getRun(runId) {
    const prisma = getPrismaClient();
    const row = await prisma.tradingRun.findUnique({
      where: { id: runId },
      include: {
        auditEvents: { orderBy: { createdAt: "asc" } },
        approvalEvents: { orderBy: { createdAt: "asc" } }
      }
    });
    return row ? mapRun(row) : null;
  },

  async createRun(signal: SignalInput) {
    const prisma = getPrismaClient();
    const created = await prisma.tradingRun.create({
      data: {
        symbol: signal.symbol,
        side: signal.side,
        mode: signal.mode,
        status: "queued",
        signal: signal as Prisma.InputJsonValue,
        auditEvents: {
          create: {
            stage: "ingest",
            message: "Trading run created",
            payload: signal as Prisma.InputJsonValue
          }
        }
      },
      include: {
        auditEvents: { orderBy: { createdAt: "asc" } },
        approvalEvents: { orderBy: { createdAt: "asc" } }
      }
    });

    return mapRun(created);
  },

  async updateRun(runId, patch) {
    await findRunOrThrow(runId);
    const prisma = getPrismaClient();
    const updated = await prisma.tradingRun.update({
      where: { id: runId },
      data: serializePatch(patch),
      include: {
        auditEvents: { orderBy: { createdAt: "asc" } },
        approvalEvents: { orderBy: { createdAt: "asc" } }
      }
    });

    return mapRun(updated);
  },

  async appendAudit(runId, stage, message, payload) {
    await findRunOrThrow(runId);
    const prisma = getPrismaClient();
    const event = createAuditEvent(stage, message, payload);
    await prisma.auditEvent.create({
      data: {
        runId,
        createdAt: new Date(event.at),
        stage,
        message,
        payload: payload == null ? Prisma.JsonNull : (payload as Prisma.InputJsonValue)
      }
    });
    return this.getRun(runId).then((run) => {
      if (!run) {
        throw new Error(`Run ${runId} not found after audit append`);
      }
      return run;
    });
  },

  async appendApproval(runId, actor, action, note, payload) {
    await findRunOrThrow(runId);
    await createApprovalRecord(runId, actor, action, note, payload);
    return this.getRun(runId).then((run) => {
      if (!run) {
        throw new Error(`Run ${runId} not found after approval append`);
      }
      return run;
    });
  },

  async updateStatus(runId, status: RunStatus, message) {
    const prisma = getPrismaClient();
    await findRunOrThrow(runId);
    await prisma.tradingRun.update({
      where: { id: runId },
      data: { status }
    });
    if (message) {
      await this.appendAudit(runId, "status", message, { status });
    }
    return this.getRun(runId).then((run) => {
      if (!run) {
        throw new Error(`Run ${runId} not found after status update`);
      }
      return run;
    });
  },

  async appendPortfolioSnapshot(snapshot) {
    const prisma = getPrismaClient();
    const created = await prisma.portfolioSnapshot.create({
      data: {
        id: snapshot.id,
        createdAt: new Date(snapshot.at),
        source: snapshot.source,
        equity: snapshot.equity,
        portfolioValue: snapshot.portfolioValue,
        cash: snapshot.cash,
        buyingPower: snapshot.buyingPower,
        longMarketValue: snapshot.longMarketValue,
        shortMarketValue: snapshot.shortMarketValue,
        unrealizedPnlUsd: snapshot.unrealizedPnlUsd,
        positionCount: snapshot.positionCount
      }
    });
    return mapPortfolioSnapshot(created);
  },

  async listPortfolioSnapshots(limit = 120) {
    const prisma = getPrismaClient();
    const rows = await prisma.portfolioSnapshot.findMany({
      orderBy: { createdAt: "desc" },
      take: limit
    });
    return rows.map(mapPortfolioSnapshot).reverse();
  },

  async replacePositionSnapshots(at, snapshots) {
    const prisma = getPrismaClient();
    const createdAt = new Date(at);
    await prisma.$transaction([
      prisma.positionSnapshot.deleteMany({ where: { createdAt } }),
      prisma.positionSnapshot.createMany({
        data: snapshots.map((snapshot) => ({
          id: snapshot.id,
          createdAt,
          symbol: snapshot.symbol,
          side: snapshot.side,
          qty: snapshot.qty,
          avgEntryPrice: snapshot.avgEntryPrice,
          currentPrice: snapshot.currentPrice,
          marketValue: snapshot.marketValue,
          unrealizedPnlUsd: snapshot.unrealizedPnlUsd,
          unrealizedPnlPercent: snapshot.unrealizedPnlPercent
        }))
      })
    ]);
    return snapshots.map((snapshot) => PositionSnapshotSchema.parse(snapshot));
  },

  async listLatestPositionSnapshots() {
    const prisma = getPrismaClient();
    const latest = await prisma.positionSnapshot.findFirst({
      orderBy: { createdAt: "desc" }
    });
    if (!latest) {
      return [];
    }
    const rows = await prisma.positionSnapshot.findMany({
      where: { createdAt: latest.createdAt },
      orderBy: { symbol: "asc" }
    });
    return rows.map(mapPositionSnapshot);
  },

  async upsertRunMetric(metric) {
    const prisma = getPrismaClient();
    const upserted = await prisma.runMetric.upsert({
      where: { runId: metric.runId },
      create: {
        runId: metric.runId,
        symbol: metric.symbol,
        side: metric.side,
        mode: metric.mode,
        status: metric.status,
        brokerStatus: metric.brokerStatus,
        requestedNotionalUsd: metric.requestedNotionalUsd,
        finalNotionalUsd: metric.finalNotionalUsd,
        latestPrice: metric.latestPrice,
        entryPrice: metric.entryPrice,
        filledAvgPrice: metric.filledAvgPrice,
        unrealizedPnlUsd: metric.unrealizedPnlUsd,
        realizedPnlUsd: metric.realizedPnlUsd,
        slippageBps: metric.slippageBps,
        decisionLatencyMs: metric.decisionLatencyMs,
        approvalLatencyMs: metric.approvalLatencyMs,
        fillLatencyMs: metric.fillLatencyMs,
        isClosed: metric.isClosed,
        closedAt: metric.closedAt ? new Date(metric.closedAt) : null,
        win: metric.win
      },
      update: {
        symbol: metric.symbol,
        side: metric.side,
        mode: metric.mode,
        status: metric.status,
        brokerStatus: metric.brokerStatus,
        requestedNotionalUsd: metric.requestedNotionalUsd,
        finalNotionalUsd: metric.finalNotionalUsd,
        latestPrice: metric.latestPrice,
        entryPrice: metric.entryPrice,
        filledAvgPrice: metric.filledAvgPrice,
        unrealizedPnlUsd: metric.unrealizedPnlUsd,
        realizedPnlUsd: metric.realizedPnlUsd,
        slippageBps: metric.slippageBps,
        decisionLatencyMs: metric.decisionLatencyMs,
        approvalLatencyMs: metric.approvalLatencyMs,
        fillLatencyMs: metric.fillLatencyMs,
        isClosed: metric.isClosed,
        closedAt: metric.closedAt ? new Date(metric.closedAt) : null,
        win: metric.win
      }
    });
    return mapRunMetric(upserted);
  },

  async listRunMetrics(limit = 50) {
    const prisma = getPrismaClient();
    const rows = await prisma.runMetric.findMany({
      orderBy: { updatedAt: "desc" },
      take: limit
    });
    return rows.map(mapRunMetric);
  },

  async replaceAgentMetrics(runId, metrics) {
    const prisma = getPrismaClient();
    await findRunOrThrow(runId);
    await prisma.$transaction([
      prisma.agentMetric.deleteMany({ where: { runId } }),
      prisma.agentMetric.createMany({
        data: metrics.map((metric) => ({
          runId: metric.runId,
          agentName: metric.agentName,
          agentRole: metric.agentRole,
          symbol: metric.symbol,
          side: metric.side,
          stance: metric.stance,
          confidence: metric.confidence,
          score: metric.score,
          attributedPnlUsd: metric.attributedPnlUsd,
          verdict: metric.verdict,
          closedRun: metric.closedRun,
          win: metric.win,
          note: metric.note
        }))
      })
    ]);
    const rows = await prisma.agentMetric.findMany({
      where: { runId },
      orderBy: { agentName: "asc" }
    });
    return rows.map(mapAgentMetric);
  },

  async listAgentMetrics() {
    const prisma = getPrismaClient();
    const rows = await prisma.agentMetric.findMany({
      orderBy: [{ updatedAt: "desc" }, { agentName: "asc" }]
    });
    return rows.map(mapAgentMetric);
  },

  async upsertTradeActivities(activities) {
    const prisma = getPrismaClient();
    if (activities.length === 0) {
      return [];
    }

    await prisma.tradeActivity.createMany({
      data: activities.map((activity) => ({
        id: activity.id,
        activityType: activity.activityType,
        orderId: activity.orderId,
        symbol: activity.symbol,
        side: activity.side,
        qty: activity.qty,
        price: activity.price,
        cumQty: activity.cumQty,
        leavesQty: activity.leavesQty,
        type: activity.type,
        transactionTime: new Date(activity.transactionTime),
        raw:
          activity.raw == null
            ? Prisma.JsonNull
            : (activity.raw as Prisma.InputJsonValue)
      })),
      skipDuplicates: true
    });

    const rows = await prisma.tradeActivity.findMany({
      where: {
        id: {
          in: activities.map((activity) => activity.id)
        }
      },
      orderBy: { transactionTime: "desc" }
    });

    return rows.map(mapTradeActivity);
  },

  async listTradeActivities(limit = 400) {
    const prisma = getPrismaClient();
    const rows = await prisma.tradeActivity.findMany({
      orderBy: [{ transactionTime: "desc" }, { id: "desc" }],
      take: limit
    });
    return rows.map(mapTradeActivity);
  },

  async createShortScan(scan) {
    const prisma = getPrismaClient();
    const nextScan = ShortScanSchema.parse(scan);
    const created = await prisma.shortScan.create({
      data: {
        id: nextScan.id,
        createdAt: new Date(nextScan.at),
        source: nextScan.source,
        status: nextScan.status,
        marketDataFeed: nextScan.marketDataFeed,
        universeSize: nextScan.universeSize,
        scannedSymbols: nextScan.scannedSymbols,
        candidateCount: nextScan.candidateCount,
        durationMs: nextScan.durationMs,
        error: nextScan.error,
        payload: nextScan as Prisma.InputJsonValue
      }
    });
    return mapShortScan(created);
  },

  async listShortScans(limit = 12) {
    const prisma = getPrismaClient();
    const rows = await prisma.shortScan.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit
    });
    return rows.map(mapShortScan);
  }
};
