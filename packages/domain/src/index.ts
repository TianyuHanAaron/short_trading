import { z } from "zod";

const symbolSchema = z.string().min(1).transform((value) => value.trim().toUpperCase());

export const executionModes = ["analysis", "paper", "live"] as const;
export const executionProviders = ["alpaca", "simulated"] as const;
export const approvalActions = ["approved", "rejected"] as const;
export const approvalStrategies = ["manual", "policy"] as const;
export const orderTypes = ["market", "limit"] as const;
export const timeInForceOptions = ["day", "gtc"] as const;
export const autoEntryModes = ["disabled", "paper", "live_approval", "live_auto"] as const;
export const executionStatuses = [
  "simulated",
  "submitted",
  "accepted",
  "partially_filled",
  "filled",
  "canceled",
  "expired",
  "rejected",
  "failed"
] as const;
export const shortScanStatuses = ["completed", "failed"] as const;
export const runStatuses = [
  "queued",
  "researching",
  "risk_review",
  "awaiting_approval",
  "approved",
  "executing",
  "completed",
  "canceled",
  "rejected",
  "failed"
] as const;
export const shortSetupTypes = [
  "catalyst_breakdown",
  "failed_rally",
  "liquidity_crack",
  "earnings_deterioration",
  "overextended_breakdown"
] as const;
export const setupPreferences = ["auto", ...shortSetupTypes] as const;
export const latencyProfiles = ["standard", "low_latency"] as const;
export const signalWorkflows = ["open_short", "cover_short"] as const;
export const signalOrigins = ["manual", "auto_entry"] as const;
export const shortActions = ["no_trade", "sell_to_open", "buy_to_cover"] as const;
export const agentNames = ["scout", "thesis", "adversary", "decision", "risk"] as const;
export const agentVerdicts = ["positive", "negative", "neutral", "pending"] as const;
export const quoteSourceModes = ["snapshot", "stream", "hybrid"] as const;

const agentNameSchema = z.preprocess(
  (value) => (value === "bull" ? "thesis" : value === "bear" ? "adversary" : value),
  z.enum(agentNames)
);

const executionProviderSchema = z.preprocess(
  (value) => (value === "playwright" ? "simulated" : value),
  z.enum(executionProviders)
);

function uniqueSymbols(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

const universeSchema = z.array(symbolSchema).max(15).default([]);

export const SignalInputSchema = z
  .object({
    symbol: symbolSchema,
    workflow: z.enum(signalWorkflows).default("open_short"),
    origin: z.enum(signalOrigins).default("manual"),
    approvalStrategy: z.enum(approvalStrategies).default("manual"),
    sourceScanId: z.string().nullable().default(null),
    sourceCandidateRank: z.number().int().positive().nullable().default(null),
    side: z.enum(["buy", "sell"]).default("sell"),
    focus: z.enum(["short"]).default("short"),
    thesis: z.string().min(10),
    notionalUsd: z.number().positive(),
    horizon: z.enum(["intraday", "swing", "position"]).default("swing"),
    mode: z.enum(executionModes).default("paper"),
    setupPreference: z.enum(setupPreferences).default("auto"),
    latencyProfile: z.enum(latencyProfiles).default("low_latency"),
    maxSpreadBps: z.number().positive().max(500).default(60),
    maxQuoteAgeMs: z.number().int().positive().default(15000),
    universeSymbols: universeSchema
  })
  .transform((input) => ({
    ...input,
    side: input.workflow === "cover_short" ? ("buy" as const) : ("sell" as const),
    focus: "short" as const,
    universeSymbols: uniqueSymbols([input.symbol, ...input.universeSymbols])
  }));

export const ShortScoutCandidateSchema = z.object({
  symbol: z.string(),
  lastPrice: z.number().positive().nullable(),
  bidPrice: z.number().positive().nullable(),
  askPrice: z.number().positive().nullable(),
  spreadBps: z.number().nonnegative().nullable(),
  quoteAgeMs: z.number().int().nonnegative().nullable(),
  changeFromPrevClosePct: z.number().nullable(),
  intradayRangePositionPct: z.number().nullable(),
  shortable: z.boolean().nullable(),
  easyToBorrow: z.boolean().nullable(),
  score: z.number(),
  notes: z.array(z.string()).default([])
});

export const ShortScanCandidateSchema = z.object({
  symbol: z.string(),
  rank: z.number().int().positive(),
  score: z.number(),
  setupType: z.enum(shortSetupTypes),
  entryReadiness: z.enum(["ready", "watch", "blocked"]),
  lastPrice: z.number().positive().nullable(),
  bidPrice: z.number().positive().nullable(),
  askPrice: z.number().positive().nullable(),
  spreadBps: z.number().nonnegative().nullable(),
  quoteAgeMs: z.number().int().nonnegative().nullable(),
  changeFromPrevClosePct: z.number().nullable(),
  intradayRangePositionPct: z.number().nullable(),
  shortable: z.boolean().nullable(),
  easyToBorrow: z.boolean().nullable(),
  marginable: z.boolean().nullable(),
  sourceTags: z.array(z.string()).default([]),
  scoreBreakdown: z.array(z.object({ label: z.string(), value: z.number() })).default([]),
  reasons: z.array(z.string()).default([])
});

export const ShortScanSchema = z.object({
  id: z.string(),
  at: z.string(),
  source: z.enum(["scheduled", "manual"]),
  status: z.enum(shortScanStatuses),
  marketDataFeed: z.enum(["iex", "sip"]),
  universeSize: z.number().int().nonnegative(),
  scannedSymbols: z.number().int().nonnegative(),
  candidateCount: z.number().int().nonnegative(),
  readyCount: z.number().int().nonnegative().default(0),
  watchCount: z.number().int().nonnegative().default(0),
  blockedCount: z.number().int().nonnegative().default(0),
  durationMs: z.number().int().nonnegative(),
  topCandidates: z.array(ShortScanCandidateSchema).default([]),
  notes: z.array(z.string()).default([]),
  error: z.string().nullable().default(null)
});

export const ScreenerMarketContextSchema = z.object({
  isOpen: z.boolean().nullable().default(null),
  phase: z.enum(["discovery", "execution"]).default("discovery"),
  summary: z.string(),
  timestamp: z.string().nullable().default(null),
  nextOpen: z.string().nullable().default(null),
  nextClose: z.string().nullable().default(null)
});

export const ShortScanOverviewSchema = z.object({
  generatedAt: z.string(),
  latestScan: ShortScanSchema.nullable(),
  recentScans: z.array(ShortScanSchema),
  marketContext: ScreenerMarketContextSchema
});

export const AutoEntryPolicySchema = z.object({
  mode: z.enum(autoEntryModes),
  notionalUsd: z.number().positive(),
  minScore: z.number().nonnegative(),
  maxCandidatesPerScan: z.number().int().positive(),
  cooldownMinutes: z.number().int().nonnegative(),
  requireMarketOpen: z.boolean(),
  requireReadyCandidates: z.boolean(),
  horizon: z.enum(["intraday", "swing", "position"]),
  latencyProfile: z.enum(latencyProfiles),
  setupPreference: z.enum(setupPreferences),
  maxSpreadBps: z.number().positive(),
  universeSize: z.number().int().positive()
});

export const AutoEntryPolicyRecordSchema = z.object({
  source: z.enum(["env", "runtime_override"]),
  updatedAt: z.string().nullable().default(null),
  updatedBy: z.string().nullable().default(null),
  policy: AutoEntryPolicySchema
});

export const TradeIntentSchema = z
  .object({
    symbol: z.string(),
    selectedSymbol: z.string().optional(),
    candidateSymbols: z.array(z.string()).default([]),
    workflow: z.enum(signalWorkflows).default("open_short"),
    focus: z.enum(["short"]).default("short"),
    action: z.enum(shortActions).default("sell_to_open"),
    setupType: z.enum(shortSetupTypes).optional(),
    thesis: z.string(),
    catalyst: z.string().optional(),
    confidence: z.number().min(0).max(1),
    horizon: z.enum(["intraday", "swing", "position"]),
    requestedNotionalUsd: z.number().positive(),
    latencyProfile: z.enum(latencyProfiles).optional(),
    entryWindow: z.string().optional(),
    invalidation: z.string().optional(),
    coverPlan: z.array(z.string()).default([]),
    candidateRanking: z.array(ShortScoutCandidateSchema).default([])
  })
  .transform((value) => ({
    ...value,
    selectedSymbol: value.selectedSymbol ?? value.symbol,
    setupType: value.setupType ?? "overextended_breakdown",
    catalyst: value.catalyst ?? value.thesis,
    latencyProfile: value.latencyProfile ?? "low_latency",
    entryWindow:
      value.entryWindow ??
      "Enter only while borrow eligibility, quote freshness, and spread quality remain acceptable.",
    invalidation:
      value.invalidation ?? "Cover if the short thesis invalidates or borrow status degrades."
  }));

export const EvidencePackSchema = z.object({
  latestPrice: z.number().positive().nullable(),
  accountBuyingPower: z.number().nonnegative().nullable(),
  marketSummary: z.string(),
  operationalNotes: z.array(z.string()).default([]),
  marketDataFeed: z.enum(["iex", "sip"]).default("iex"),
  account: z
    .object({
      accountNumber: z.string(),
      status: z.string(),
      currency: z.string(),
      multiplier: z.number().nullable(),
      buyingPower: z.number().nonnegative(),
      regtBuyingPower: z.number().nonnegative().nullable(),
      daytradingBuyingPower: z.number().nonnegative().nullable(),
      cash: z.number().nonnegative(),
      portfolioValue: z.number().nonnegative(),
      equity: z.number().nonnegative(),
      lastEquity: z.number().nonnegative().nullable(),
      lastMaintenanceMargin: z.number().nonnegative().nullable(),
      patternDayTrader: z.boolean().nullable(),
      daytradeCount: z.number().int().nonnegative().nullable(),
      longMarketValue: z.number().nonnegative().nullable(),
      shortMarketValue: z.number().nonnegative().nullable(),
      tradingBlocked: z.boolean().default(false),
      accountBlocked: z.boolean().default(false),
      transfersBlocked: z.boolean().default(false),
      updatedAt: z.string()
    })
    .nullable()
    .default(null),
  asset: z
    .object({
      assetId: z.string().nullable(),
      symbol: z.string(),
      name: z.string().nullable(),
      exchange: z.string().nullable(),
      status: z.string(),
      tradable: z.boolean(),
      marginable: z.boolean().nullable(),
      shortable: z.boolean().nullable(),
      easyToBorrow: z.boolean().nullable(),
      fractionable: z.boolean().nullable(),
      maintenanceMarginRequirement: z.number().nullable(),
      attributes: z.array(z.string()).default([]),
      updatedAt: z.string()
    })
    .nullable()
    .default(null),
  clock: z
    .object({
      timestamp: z.string(),
      isOpen: z.boolean(),
      nextOpen: z.string(),
      nextClose: z.string()
    })
    .nullable()
    .default(null),
  position: z
    .object({
      assetId: z.string().nullable(),
      symbol: z.string(),
      side: z.enum(["long", "short"]).nullable(),
      qty: z.number(),
      avgEntryPrice: z.number().nullable(),
      marketValue: z.number().nullable(),
      unrealizedPl: z.number().nullable(),
      unrealizedPlPercent: z.number().nullable(),
      currentPrice: z.number().nullable(),
      updatedAt: z.string()
    })
    .nullable()
    .default(null),
  recentOrders: z
    .array(
      z.object({
        id: z.string(),
        clientOrderId: z.string().nullable(),
        symbol: z.string(),
        side: z.enum(["buy", "sell"]),
        type: z.string(),
        status: z.string(),
        timeInForce: z.string(),
        limitPrice: z.number().nullable().default(null),
        stopPrice: z.number().nullable().default(null),
        extendedHours: z.boolean().nullable().default(null),
        submittedAt: z.string().nullable(),
        filledAt: z.string().nullable(),
        filledQty: z.number().nullable(),
        filledAvgPrice: z.number().nullable(),
        notionalUsd: z.number().nullable(),
        qty: z.number().nullable(),
        cancelRequestedAt: z.string().nullable().default(null),
        replacedAt: z.string().nullable().default(null),
        replacedBy: z.string().nullable().default(null),
        replaces: z.string().nullable().default(null),
        updatedAt: z.string()
      })
    )
    .default([]),
  quote: z
    .object({
      symbol: z.string(),
      bidPrice: z.number().positive().nullable(),
      askPrice: z.number().positive().nullable(),
      midPrice: z.number().positive().nullable(),
      lastTradePrice: z.number().positive().nullable(),
      minuteClose: z.number().positive().nullable(),
      dayOpen: z.number().positive().nullable(),
      dayHigh: z.number().positive().nullable(),
      dayLow: z.number().positive().nullable(),
      dayClose: z.number().positive().nullable(),
      prevDayClose: z.number().positive().nullable(),
      changeFromPrevClosePct: z.number().nullable(),
      intradayRangePositionPct: z.number().nullable(),
      spreadBps: z.number().nonnegative().nullable(),
      quoteTimestamp: z.string().nullable(),
      tradeTimestamp: z.string().nullable(),
      minuteTimestamp: z.string().nullable(),
      quoteAgeMs: z.number().int().nonnegative().nullable(),
      sourceFeed: z.enum(["iex", "sip"]),
      sourceMode: z.enum(quoteSourceModes).default("snapshot"),
      note: z.string().nullable()
    })
    .nullable()
    .default(null),
  marketDataPolicy: z
    .object({
      preferredFeed: z.enum(["iex", "sip"]),
      activeFeed: z.enum(["iex", "sip"]),
      fallbackApplied: z.boolean().default(false),
      liveStreaming: z.boolean().default(false),
      subscribedToStream: z.boolean().default(false),
      quoteSourceMode: z.enum(quoteSourceModes).default("snapshot")
    })
    .default({
      preferredFeed: "iex",
      activeFeed: "iex",
      fallbackApplied: false,
      liveStreaming: false,
      subscribedToStream: false,
      quoteSourceMode: "snapshot"
    }),
  borrow: z
    .object({
      shortable: z.boolean().nullable(),
      easyToBorrow: z.boolean().nullable(),
      eligibleToShort: z.boolean(),
      maintenanceMarginRequirement: z.number().nullable(),
      overnightBorrowRisk: z.enum(["low", "moderate", "high"]).default("moderate")
    })
    .nullable()
    .default(null),
  latency: z
    .object({
      profile: z.enum(latencyProfiles),
      maxSpreadBps: z.number().positive(),
      maxQuoteAgeMs: z.number().int().positive(),
      quoteAgeMs: z.number().int().nonnegative().nullable(),
      spreadBps: z.number().nonnegative().nullable(),
      freshEnough: z.boolean(),
      spreadWithinTolerance: z.boolean(),
      entryReadiness: z.enum(["ready", "caution", "blocked"])
    })
    .nullable()
    .default(null),
  scoutCandidates: z.array(ShortScoutCandidateSchema).default([])
});

export const DebateCaseSchema = z.object({
  summary: z.string(),
  keyPoints: z.array(z.string()).min(2),
  confidence: z.number().min(0).max(1).nullable().optional(),
  urgency: z.enum(latencyProfiles).nullable().optional()
});

export const OrderPlanSchema = z
  .object({
    symbol: z.string(),
    side: z.enum(["buy", "sell"]),
    action: z.enum(shortActions).default("sell_to_open"),
    notionalUsd: z.number().nonnegative(),
    orderType: z.enum(orderTypes).default("market"),
    timeInForce: z.enum(timeInForceOptions).default("day"),
    limitPrice: z.number().positive().nullable().optional(),
    extendedHours: z.boolean().default(false),
    rationale: z.string(),
    confidence: z.number().min(0).max(1),
    setupType: z.enum(shortSetupTypes).optional(),
    latencyProfile: z.enum(latencyProfiles).optional(),
    maxSpreadBps: z.number().positive().nullable().default(null),
    maxQuoteAgeMs: z.number().int().positive().nullable().default(null),
    entryReference: z.string().nullable().default(null),
    invalidation: z.string().nullable().default(null),
    coverPlan: z.array(z.string()).default([])
  })
  .transform((value) => ({
    ...value,
    setupType: value.setupType ?? "overextended_breakdown",
    latencyProfile: value.latencyProfile ?? "low_latency"
  }));

export const RiskDecisionSchema = z.object({
  approved: z.boolean(),
  requiresApproval: z.boolean(),
  approvalMode: z.enum(["none", "manual", "policy"]).default("none"),
  executionMode: z.enum(executionModes),
  executionAction: z.enum(shortActions).default("sell_to_open"),
  finalNotionalUsd: z.number().nonnegative(),
  reasons: z.array(z.string()).default([]),
  blocked: z.boolean().default(false)
});

export const AlpacaOrderSnapshotSchema = z.object({
  id: z.string(),
  clientOrderId: z.string().nullable(),
  symbol: z.string(),
  side: z.enum(["buy", "sell"]),
  status: z.string(),
  type: z.string(),
  timeInForce: z.string(),
  orderClass: z.string().nullable(),
  qty: z.number().nullable(),
  notionalUsd: z.number().nullable(),
  filledQty: z.number().nullable(),
  filledAvgPrice: z.number().nullable(),
  limitPrice: z.number().nullable(),
  stopPrice: z.number().nullable(),
  extendedHours: z.boolean().nullable(),
  submittedAt: z.string().nullable(),
  filledAt: z.string().nullable(),
  cancelRequestedAt: z.string().nullable().default(null),
  canceledAt: z.string().nullable(),
  expiredAt: z.string().nullable(),
  failedAt: z.string().nullable().default(null),
  replacedAt: z.string().nullable().default(null),
  replacedBy: z.string().nullable().default(null),
  replaces: z.string().nullable().default(null),
  updatedAt: z.string(),
  raw: z.unknown().optional()
});

export const AlpacaTradeUpdateSchema = z.object({
  event: z.string(),
  executionId: z.string().nullable().optional(),
  timestamp: z.string().nullable().optional(),
  price: z.number().nullable().optional(),
  qty: z.number().nullable().optional(),
  positionQty: z.number().nullable().optional(),
  order: AlpacaOrderSnapshotSchema,
  raw: z.unknown().optional()
});

export const ExecutionResultSchema = z.object({
  provider: executionProviderSchema,
  status: z.enum(executionStatuses),
  brokerOrderId: z.string().nullable(),
  clientOrderId: z.string().nullable().optional(),
  requestId: z.string().nullable().optional(),
  brokerStatus: z.string().nullable().optional(),
  message: z.string(),
  order: AlpacaOrderSnapshotSchema.nullable().optional(),
  tradeUpdates: z.array(AlpacaTradeUpdateSchema).default([]),
  submittedPayload: z.record(z.string(), z.unknown()).nullable().optional(),
  raw: z.unknown().optional()
});

export const AuditEventSchema = z.object({
  at: z.string(),
  stage: z.string(),
  message: z.string(),
  payload: z.unknown().optional()
});

export const ApprovalEventSchema = z.object({
  id: z.string(),
  at: z.string(),
  actorId: z.string(),
  actorLabel: z.string(),
  action: z.enum(approvalActions),
  note: z.string().nullable().optional(),
  payload: z.unknown().optional()
});

export const AlpacaAccountSnapshotSchema = z.object({
  accountNumber: z.string(),
  status: z.string(),
  currency: z.string(),
  multiplier: z.number().nullable(),
  buyingPower: z.number().nonnegative(),
  regtBuyingPower: z.number().nonnegative().nullable(),
  daytradingBuyingPower: z.number().nonnegative().nullable(),
  cash: z.number().nonnegative(),
  portfolioValue: z.number().nonnegative(),
  equity: z.number().nonnegative(),
  lastEquity: z.number().nonnegative().nullable(),
  lastMaintenanceMargin: z.number().nonnegative().nullable(),
  patternDayTrader: z.boolean().nullable(),
  daytradeCount: z.number().int().nonnegative().nullable(),
  longMarketValue: z.number().nonnegative().nullable(),
  shortMarketValue: z.number().nonnegative().nullable(),
  tradingBlocked: z.boolean().default(false),
  accountBlocked: z.boolean().default(false),
  transfersBlocked: z.boolean().default(false),
  updatedAt: z.string()
});

export const AlpacaAssetSnapshotSchema = z.object({
  assetId: z.string().nullable(),
  symbol: z.string(),
  name: z.string().nullable(),
  exchange: z.string().nullable(),
  status: z.string(),
  tradable: z.boolean(),
  marginable: z.boolean().nullable(),
  shortable: z.boolean().nullable(),
  easyToBorrow: z.boolean().nullable(),
  fractionable: z.boolean().nullable(),
  maintenanceMarginRequirement: z.number().nullable(),
  attributes: z.array(z.string()).default([]),
  updatedAt: z.string()
});

export const AlpacaClockSchema = z.object({
  timestamp: z.string(),
  isOpen: z.boolean(),
  nextOpen: z.string(),
  nextClose: z.string()
});

export const AlpacaPositionSnapshotSchema = z.object({
  assetId: z.string().nullable(),
  symbol: z.string(),
  side: z.enum(["long", "short"]).nullable(),
  qty: z.number(),
  avgEntryPrice: z.number().nullable(),
  marketValue: z.number().nullable(),
  unrealizedPl: z.number().nullable(),
  unrealizedPlPercent: z.number().nullable(),
  currentPrice: z.number().nullable(),
  updatedAt: z.string()
});

export const BrokerOrderSummarySchema = z.object({
  id: z.string(),
  clientOrderId: z.string().nullable(),
  symbol: z.string(),
  side: z.enum(["buy", "sell"]),
  type: z.string(),
  status: z.string(),
  timeInForce: z.string(),
  limitPrice: z.number().nullable().default(null),
  stopPrice: z.number().nullable().default(null),
  extendedHours: z.boolean().nullable().default(null),
  submittedAt: z.string().nullable(),
  filledAt: z.string().nullable(),
  filledQty: z.number().nullable(),
  filledAvgPrice: z.number().nullable(),
  notionalUsd: z.number().nullable(),
  qty: z.number().nullable(),
  cancelRequestedAt: z.string().nullable().default(null),
  replacedAt: z.string().nullable().default(null),
  replacedBy: z.string().nullable().default(null),
  replaces: z.string().nullable().default(null),
  updatedAt: z.string()
});

export const PortfolioSnapshotSchema = z.object({
  id: z.string(),
  at: z.string(),
  source: z.enum(["worker", "manual"]).default("worker"),
  equity: z.number(),
  portfolioValue: z.number(),
  cash: z.number(),
  buyingPower: z.number(),
  longMarketValue: z.number().nullable(),
  shortMarketValue: z.number().nullable(),
  unrealizedPnlUsd: z.number(),
  positionCount: z.number().int().nonnegative()
});

export const PositionSnapshotSchema = z.object({
  id: z.string(),
  at: z.string(),
  symbol: z.string(),
  side: z.enum(["long", "short"]).nullable(),
  qty: z.number(),
  avgEntryPrice: z.number().nullable(),
  currentPrice: z.number().nullable(),
  marketValue: z.number().nullable(),
  unrealizedPnlUsd: z.number().nullable(),
  unrealizedPnlPercent: z.number().nullable()
});

export const RunMetricSchema = z.object({
  runId: z.string(),
  symbol: z.string(),
  side: z.string(),
  mode: z.enum(executionModes),
  status: z.enum(runStatuses),
  brokerStatus: z.string().nullable(),
  requestedNotionalUsd: z.number().nonnegative(),
  finalNotionalUsd: z.number().nullable(),
  latestPrice: z.number().nullable(),
  entryPrice: z.number().nullable(),
  filledAvgPrice: z.number().nullable(),
  unrealizedPnlUsd: z.number().nullable(),
  realizedPnlUsd: z.number().nullable(),
  slippageBps: z.number().nullable(),
  decisionLatencyMs: z.number().int().nonnegative().nullable(),
  approvalLatencyMs: z.number().int().nonnegative().nullable(),
  fillLatencyMs: z.number().int().nonnegative().nullable(),
  isClosed: z.boolean().default(false),
  closedAt: z.string().nullable().default(null),
  win: z.boolean().nullable().default(null),
  updatedAt: z.string()
});

export const AgentMetricSchema = z.object({
  runId: z.string(),
  agentName: agentNameSchema,
  agentRole: z.string(),
  symbol: z.string(),
  side: z.string(),
  stance: z.string(),
  confidence: z.number().min(0).max(1).nullable(),
  score: z.number(),
  attributedPnlUsd: z.number().nullable(),
  verdict: z.enum(agentVerdicts),
  closedRun: z.boolean().default(false),
  win: z.boolean().nullable().default(null),
  note: z.string().nullable(),
  updatedAt: z.string()
});

export const AgentSummarySchema = z.object({
  agentName: agentNameSchema,
  avgScore: z.number(),
  totalAttributedPnlUsd: z.number(),
  closedRuns: z.number().int().nonnegative(),
  wins: z.number().int().nonnegative(),
  losses: z.number().int().nonnegative(),
  breakevenRuns: z.number().int().nonnegative(),
  winRatePct: z.number().nullable(),
  positiveRuns: z.number().int().nonnegative(),
  negativeRuns: z.number().int().nonnegative(),
  pendingRuns: z.number().int().nonnegative(),
  lastUpdatedAt: z.string().nullable()
});

export const AlpacaTradeActivitySchema = z.object({
  id: z.string(),
  activityType: z.string(),
  orderId: z.string().nullable(),
  symbol: z.string(),
  side: z.enum(["buy", "sell"]),
  qty: z.number().positive(),
  price: z.number().positive(),
  cumQty: z.number().nullable(),
  leavesQty: z.number().nullable(),
  type: z.string(),
  transactionTime: z.string(),
  raw: z.unknown().optional()
});

export const SymbolPerformanceSchema = z.object({
  symbol: z.string(),
  totalRuns: z.number().int().nonnegative(),
  closedRuns: z.number().int().nonnegative(),
  wins: z.number().int().nonnegative(),
  losses: z.number().int().nonnegative(),
  winRatePct: z.number().nullable(),
  realizedPnlUsd: z.number(),
  unrealizedPnlUsd: z.number(),
  totalPnlUsd: z.number(),
  lastTradeAt: z.string().nullable()
});

export const ObservabilityOverviewSchema = z.object({
  generatedAt: z.string(),
  summary: z.object({
    equity: z.number().nullable(),
    portfolioValue: z.number().nullable(),
    cash: z.number().nullable(),
    buyingPower: z.number().nullable(),
    openPositionCount: z.number().int().nonnegative(),
    totalUnrealizedPnlUsd: z.number(),
    totalRealizedPnlUsd: z.number(),
    totalNetPnlUsd: z.number(),
    equityChangeUsd: z.number().nullable(),
    equityChangePct: z.number().nullable(),
    closedRunCount: z.number().int().nonnegative(),
    closedRunWinRatePct: z.number().nullable(),
    queuedRuns: z.number().int().nonnegative(),
    awaitingApprovalRuns: z.number().int().nonnegative(),
    executingRuns: z.number().int().nonnegative(),
    completedRuns: z.number().int().nonnegative(),
    rejectedRuns: z.number().int().nonnegative()
  }),
  equityCurve: z.array(
    z.object({
      at: z.string(),
      equity: z.number(),
      portfolioValue: z.number(),
      unrealizedPnlUsd: z.number()
    })
  ),
  realizedCurve: z.array(
    z.object({
      at: z.string(),
      cumulativeRealizedPnlUsd: z.number()
    })
  ),
  latestPositions: z.array(PositionSnapshotSchema),
  recentRunMetrics: z.array(RunMetricSchema),
  agentSummary: z.array(AgentSummarySchema),
  symbolPerformance: z.array(SymbolPerformanceSchema)
});

export const TradingRunSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  signal: SignalInputSchema,
  status: z.enum(runStatuses),
  tradeIntent: TradeIntentSchema.optional(),
  evidencePack: EvidencePackSchema.optional(),
  bullCase: DebateCaseSchema.optional(),
  bearCase: DebateCaseSchema.optional(),
  orderPlan: OrderPlanSchema.optional(),
  riskDecision: RiskDecisionSchema.optional(),
  executionResult: ExecutionResultSchema.optional(),
  auditEvents: z.array(AuditEventSchema).default([]),
  approvalEvents: z.array(ApprovalEventSchema).default([])
});

export type SignalInput = z.infer<typeof SignalInputSchema>;
export type TradeIntent = z.infer<typeof TradeIntentSchema>;
export type ShortScoutCandidate = z.infer<typeof ShortScoutCandidateSchema>;
export type ShortScanCandidate = z.infer<typeof ShortScanCandidateSchema>;
export type ShortScan = z.infer<typeof ShortScanSchema>;
export type ShortScanOverview = z.infer<typeof ShortScanOverviewSchema>;
export type AutoEntryPolicy = z.infer<typeof AutoEntryPolicySchema>;
export type AutoEntryPolicyRecord = z.infer<typeof AutoEntryPolicyRecordSchema>;
export type EvidencePack = z.infer<typeof EvidencePackSchema>;
export type DebateCase = z.infer<typeof DebateCaseSchema>;
export type OrderPlan = z.infer<typeof OrderPlanSchema>;
export type RiskDecision = z.infer<typeof RiskDecisionSchema>;
export type AlpacaOrderSnapshot = z.infer<typeof AlpacaOrderSnapshotSchema>;
export type AlpacaTradeUpdate = z.infer<typeof AlpacaTradeUpdateSchema>;
export type ExecutionResult = z.infer<typeof ExecutionResultSchema>;
export type AuditEvent = z.infer<typeof AuditEventSchema>;
export type ApprovalEvent = z.infer<typeof ApprovalEventSchema>;
export type ApprovalAction = (typeof approvalActions)[number];
export type ApprovalStrategy = (typeof approvalStrategies)[number];
export type TradingRun = z.infer<typeof TradingRunSchema>;
export type AutoEntryMode = (typeof autoEntryModes)[number];
export type RunStatus = (typeof runStatuses)[number];
export type ExecutionMode = (typeof executionModes)[number];
export type ShortSetupType = (typeof shortSetupTypes)[number];
export type LatencyProfile = (typeof latencyProfiles)[number];
export type SignalWorkflow = (typeof signalWorkflows)[number];
export type SignalOrigin = (typeof signalOrigins)[number];
export type ShortAction = (typeof shortActions)[number];
export type AlpacaAccountSnapshot = z.infer<typeof AlpacaAccountSnapshotSchema>;
export type AlpacaAssetSnapshot = z.infer<typeof AlpacaAssetSnapshotSchema>;
export type AlpacaClockSnapshot = z.infer<typeof AlpacaClockSchema>;
export type AlpacaPositionSnapshot = z.infer<typeof AlpacaPositionSnapshotSchema>;
export type BrokerOrderSummary = z.infer<typeof BrokerOrderSummarySchema>;
export type AgentName = (typeof agentNames)[number];
export type AgentVerdict = (typeof agentVerdicts)[number];
export type PortfolioSnapshot = z.infer<typeof PortfolioSnapshotSchema>;
export type PositionSnapshot = z.infer<typeof PositionSnapshotSchema>;
export type RunMetric = z.infer<typeof RunMetricSchema>;
export type AgentMetric = z.infer<typeof AgentMetricSchema>;
export type AgentSummary = z.infer<typeof AgentSummarySchema>;
export type AlpacaTradeActivity = z.infer<typeof AlpacaTradeActivitySchema>;
export type SymbolPerformance = z.infer<typeof SymbolPerformanceSchema>;
export type ObservabilityOverview = z.infer<typeof ObservabilityOverviewSchema>;

export function createAuditEvent(stage: string, message: string, payload?: unknown): AuditEvent {
  return {
    at: new Date().toISOString(),
    stage,
    message,
    payload
  };
}

export function createApprovalEvent(input: {
  id: string;
  actorId: string;
  actorLabel: string;
  action: ApprovalAction;
  note?: string | null;
  payload?: unknown;
}): ApprovalEvent {
  return {
    id: input.id,
    at: new Date().toISOString(),
    actorId: input.actorId,
    actorLabel: input.actorLabel,
    action: input.action,
    note: input.note ?? null,
    payload: input.payload
  };
}

export function resolveUniverseSymbols(signal: SignalInput): string[] {
  return uniqueSymbols([signal.symbol, ...signal.universeSymbols]);
}
