import { hasDatabase } from "@mvp/config";
import type {
  AgentMetric,
  AlpacaTradeActivity,
  ApprovalAction,
  PortfolioSnapshot,
  PositionSnapshot,
  ShortScan,
  RunMetric,
  RunStatus,
  SignalInput,
  TradingRun
} from "@mvp/domain";
import { fileStore } from "./file-store";
import { prismaStore } from "./prisma-store";
import type { ApprovalActor } from "./types";

function getStore() {
  return hasDatabase() ? prismaStore : fileStore;
}

export async function listRuns(): Promise<TradingRun[]> {
  return getStore().listRuns();
}

export async function getRun(runId: string): Promise<TradingRun | null> {
  return getStore().getRun(runId);
}

export async function createRun(signal: SignalInput): Promise<TradingRun> {
  return getStore().createRun(signal);
}

export async function updateRun(runId: string, patch: Partial<TradingRun>): Promise<TradingRun> {
  return getStore().updateRun(runId, patch);
}

export async function appendAudit(runId: string, stage: string, message: string, payload?: unknown) {
  return getStore().appendAudit(runId, stage, message, payload);
}

export async function appendApproval(
  runId: string,
  actor: ApprovalActor,
  action: ApprovalAction,
  note?: string | null,
  payload?: unknown
) {
  return getStore().appendApproval(runId, actor, action, note, payload);
}

export async function updateStatus(runId: string, status: RunStatus, message?: string) {
  return getStore().updateStatus(runId, status, message);
}

export async function appendPortfolioSnapshot(snapshot: PortfolioSnapshot) {
  return getStore().appendPortfolioSnapshot(snapshot);
}

export async function listPortfolioSnapshots(limit?: number) {
  return getStore().listPortfolioSnapshots(limit);
}

export async function replacePositionSnapshots(at: string, snapshots: PositionSnapshot[]) {
  return getStore().replacePositionSnapshots(at, snapshots);
}

export async function listLatestPositionSnapshots() {
  return getStore().listLatestPositionSnapshots();
}

export async function upsertRunMetric(metric: RunMetric) {
  return getStore().upsertRunMetric(metric);
}

export async function listRunMetrics(limit?: number) {
  return getStore().listRunMetrics(limit);
}

export async function replaceAgentMetrics(runId: string, metrics: AgentMetric[]) {
  return getStore().replaceAgentMetrics(runId, metrics);
}

export async function listAgentMetrics() {
  return getStore().listAgentMetrics();
}

export async function upsertTradeActivities(activities: AlpacaTradeActivity[]) {
  return getStore().upsertTradeActivities(activities);
}

export async function listTradeActivities(limit?: number) {
  return getStore().listTradeActivities(limit);
}

export async function createShortScan(scan: ShortScan) {
  return getStore().createShortScan(scan);
}

export async function listShortScans(limit?: number) {
  return getStore().listShortScans(limit);
}

export type { ApprovalActor } from "./types";
