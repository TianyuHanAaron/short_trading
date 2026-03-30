import type {
  AgentMetric,
  AlpacaTradeActivity,
  ApprovalAction,
  PortfolioSnapshot,
  ShortScan,
  RunStatus,
  RunMetric,
  SignalInput,
  PositionSnapshot,
  TradingRun
} from "@mvp/domain";

export type ApprovalActor = {
  actorId: string;
  actorLabel: string;
};

export interface RunStore {
  listRuns(): Promise<TradingRun[]>;
  getRun(runId: string): Promise<TradingRun | null>;
  createRun(signal: SignalInput): Promise<TradingRun>;
  updateRun(runId: string, patch: Partial<TradingRun>): Promise<TradingRun>;
  appendAudit(runId: string, stage: string, message: string, payload?: unknown): Promise<TradingRun>;
  appendApproval(
    runId: string,
    actor: ApprovalActor,
    action: ApprovalAction,
    note?: string | null,
    payload?: unknown
  ): Promise<TradingRun>;
  updateStatus(runId: string, status: RunStatus, message?: string): Promise<TradingRun>;
  appendPortfolioSnapshot(snapshot: PortfolioSnapshot): Promise<PortfolioSnapshot>;
  listPortfolioSnapshots(limit?: number): Promise<PortfolioSnapshot[]>;
  replacePositionSnapshots(at: string, snapshots: PositionSnapshot[]): Promise<PositionSnapshot[]>;
  listLatestPositionSnapshots(): Promise<PositionSnapshot[]>;
  upsertRunMetric(metric: RunMetric): Promise<RunMetric>;
  listRunMetrics(limit?: number): Promise<RunMetric[]>;
  replaceAgentMetrics(runId: string, metrics: AgentMetric[]): Promise<AgentMetric[]>;
  listAgentMetrics(): Promise<AgentMetric[]>;
  upsertTradeActivities(activities: AlpacaTradeActivity[]): Promise<AlpacaTradeActivity[]>;
  listTradeActivities(limit?: number): Promise<AlpacaTradeActivity[]>;
  createShortScan(scan: ShortScan): Promise<ShortScan>;
  listShortScans(limit?: number): Promise<ShortScan[]>;
}
