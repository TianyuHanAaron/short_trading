import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { appConfig } from "@mvp/config";
import {
  AgentMetricSchema,
  AlpacaTradeActivitySchema,
  createApprovalEvent,
  createAuditEvent,
  type AgentMetric,
  type AlpacaTradeActivity,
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
  TradingRunSchema
} from "@mvp/domain";
import type { ApprovalActor, RunStore } from "./types";

type RunStoreShape = {
  runs: TradingRun[];
};

type TelemetryStoreShape = {
  portfolioSnapshots: PortfolioSnapshot[];
  positionSnapshots: PositionSnapshot[];
  runMetrics: RunMetric[];
  agentMetrics: AgentMetric[];
  tradeActivities: AlpacaTradeActivity[];
  shortScans: ShortScan[];
};

const runsFile = path.join(appConfig.runtimeDir, "runs.json");
const telemetryFile = path.join(appConfig.runtimeDir, "telemetry.json");

async function ensureRuntimeDir() {
  await mkdir(appConfig.runtimeDir, { recursive: true });
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  await ensureRuntimeDir();
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonFile(filePath: string, value: unknown) {
  await ensureRuntimeDir();
  await writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
}

async function readRunStore(): Promise<RunStoreShape> {
  const parsed = await readJsonFile<RunStoreShape>(runsFile, { runs: [] });
  return {
    runs: (parsed.runs ?? []).map((run) =>
      TradingRunSchema.parse({
        ...run,
        approvalEvents: run.approvalEvents ?? []
      })
    )
  };
}

async function writeRunStore(store: RunStoreShape) {
  await writeJsonFile(runsFile, store);
}

async function readTelemetryStore(): Promise<TelemetryStoreShape> {
  const parsed = await readJsonFile<TelemetryStoreShape>(telemetryFile, {
    portfolioSnapshots: [],
    positionSnapshots: [],
    runMetrics: [],
    agentMetrics: [],
    tradeActivities: [],
    shortScans: []
  });

  return {
    portfolioSnapshots: (parsed.portfolioSnapshots ?? []).map((snapshot) =>
      PortfolioSnapshotSchema.parse(snapshot)
    ),
    positionSnapshots: (parsed.positionSnapshots ?? []).map((snapshot) =>
      PositionSnapshotSchema.parse(snapshot)
    ),
    runMetrics: (parsed.runMetrics ?? []).map((metric) => RunMetricSchema.parse(metric)),
    agentMetrics: (parsed.agentMetrics ?? []).map((metric) => AgentMetricSchema.parse(metric)),
    tradeActivities: (parsed.tradeActivities ?? []).map((activity) =>
      AlpacaTradeActivitySchema.parse(activity)
    ),
    shortScans: (parsed.shortScans ?? []).map((scan) => ShortScanSchema.parse(scan))
  };
}

async function writeTelemetryStore(store: TelemetryStoreShape) {
  await writeJsonFile(telemetryFile, store);
}

function sortDescending<
  T extends { updatedAt?: string; at?: string; createdAt?: string; transactionTime?: string }
>(items: T[]) {
  return [...items].sort((a, b) => {
    const left = a.updatedAt ?? a.at ?? a.createdAt ?? a.transactionTime ?? "";
    const right = b.updatedAt ?? b.at ?? b.createdAt ?? b.transactionTime ?? "";
    return right.localeCompare(left);
  });
}

export const fileStore: RunStore = {
  async listRuns() {
    const store = await readRunStore();
    return [...store.runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async getRun(runId) {
    const store = await readRunStore();
    return store.runs.find((run) => run.id === runId) ?? null;
  },

  async createRun(signal: SignalInput) {
    const store = await readRunStore();
    const now = new Date().toISOString();
    const run: TradingRun = {
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
      signal,
      status: "queued",
      auditEvents: [createAuditEvent("ingest", "Trading run created", signal)],
      approvalEvents: []
    };

    store.runs.unshift(run);
    await writeRunStore(store);
    return run;
  },

  async updateRun(runId, patch) {
    const store = await readRunStore();
    const index = store.runs.findIndex((run) => run.id === runId);
    if (index === -1) {
      throw new Error(`Run ${runId} not found`);
    }

    const next: TradingRun = TradingRunSchema.parse({
      ...store.runs[index],
      ...patch,
      updatedAt: new Date().toISOString(),
      approvalEvents: patch.approvalEvents ?? store.runs[index].approvalEvents ?? []
    });

    store.runs[index] = next;
    await writeRunStore(store);
    return next;
  },

  async appendAudit(runId, stage, message, payload) {
    const run = await this.getRun(runId);
    if (!run) {
      throw new Error(`Run ${runId} not found`);
    }

    return this.updateRun(runId, {
      auditEvents: [...run.auditEvents, createAuditEvent(stage, message, payload)]
    });
  },

  async appendApproval(runId, actor: ApprovalActor, action, note, payload) {
    const run = await this.getRun(runId);
    if (!run) {
      throw new Error(`Run ${runId} not found`);
    }

    return this.updateRun(runId, {
      approvalEvents: [
        ...run.approvalEvents,
        createApprovalEvent({
          id: randomUUID(),
          actorId: actor.actorId,
          actorLabel: actor.actorLabel,
          action,
          note,
          payload
        })
      ]
    });
  },

  async updateStatus(runId, status: RunStatus, message) {
    const run = await this.updateRun(runId, { status });
    if (message) {
      await this.appendAudit(runId, "status", message, { status });
    }
    return run;
  },

  async appendPortfolioSnapshot(snapshot) {
    const store = await readTelemetryStore();
    store.portfolioSnapshots.push(PortfolioSnapshotSchema.parse(snapshot));
    await writeTelemetryStore(store);
    return snapshot;
  },

  async listPortfolioSnapshots(limit = 120) {
    const store = await readTelemetryStore();
    return sortDescending(store.portfolioSnapshots).slice(0, limit).reverse();
  },

  async replacePositionSnapshots(at, snapshots) {
    const store = await readTelemetryStore();
    store.positionSnapshots = store.positionSnapshots.filter((snapshot) => snapshot.at !== at);
    store.positionSnapshots.push(
      ...snapshots.map((snapshot) => PositionSnapshotSchema.parse(snapshot))
    );
    await writeTelemetryStore(store);
    return snapshots;
  },

  async listLatestPositionSnapshots() {
    const store = await readTelemetryStore();
    const latestAt = sortDescending(store.positionSnapshots)[0]?.at;
    if (!latestAt) {
      return [];
    }
    return store.positionSnapshots
      .filter((snapshot) => snapshot.at === latestAt)
      .sort((a, b) => a.symbol.localeCompare(b.symbol));
  },

  async upsertRunMetric(metric) {
    const store = await readTelemetryStore();
    const nextMetric = RunMetricSchema.parse(metric);
    const index = store.runMetrics.findIndex((entry) => entry.runId === metric.runId);

    if (index === -1) {
      store.runMetrics.push(nextMetric);
    } else {
      store.runMetrics[index] = nextMetric;
    }

    await writeTelemetryStore(store);
    return nextMetric;
  },

  async listRunMetrics(limit = 50) {
    const store = await readTelemetryStore();
    return sortDescending(store.runMetrics).slice(0, limit);
  },

  async replaceAgentMetrics(runId, metrics) {
    const store = await readTelemetryStore();
    store.agentMetrics = store.agentMetrics.filter((metric) => metric.runId !== runId);
    store.agentMetrics.push(...metrics.map((metric) => AgentMetricSchema.parse(metric)));
    await writeTelemetryStore(store);
    return metrics;
  },

  async listAgentMetrics() {
    const store = await readTelemetryStore();
    return sortDescending(store.agentMetrics);
  },

  async upsertTradeActivities(activities) {
    const store = await readTelemetryStore();
    const byId = new Map(store.tradeActivities.map((activity) => [activity.id, activity]));
    for (const activity of activities) {
      const nextActivity = AlpacaTradeActivitySchema.parse(activity);
      byId.set(nextActivity.id, nextActivity);
    }
    store.tradeActivities = sortDescending(Array.from(byId.values()));
    await writeTelemetryStore(store);
    return activities;
  },

  async listTradeActivities(limit = 400) {
    const store = await readTelemetryStore();
    return sortDescending(store.tradeActivities).slice(0, limit);
  },

  async createShortScan(scan) {
    const store = await readTelemetryStore();
    const nextScan = ShortScanSchema.parse(scan);
    store.shortScans = sortDescending(
      [...store.shortScans.filter((entry) => entry.id !== nextScan.id), nextScan]
    );
    await writeTelemetryStore(store);
    return nextScan;
  },

  async listShortScans(limit = 12) {
    const store = await readTelemetryStore();
    return sortDescending(store.shortScans).slice(0, limit);
  }
};
