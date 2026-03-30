import {
  EvidencePackSchema,
  OrderPlanSchema,
  SignalInputSchema,
  type EvidencePack,
  type OrderPlan,
  type SignalInput
} from "../packages/domain/src/index.ts";

export function makeSignal(overrides: Partial<SignalInput> = {}): SignalInput {
  return SignalInputSchema.parse({
    symbol: "TSLA",
    workflow: "open_short",
    side: "sell",
    focus: "short",
    thesis: "Weak tape and failed rallies keep this name in a short-focused workflow.",
    notionalUsd: 500,
    horizon: "swing",
    mode: "paper",
    setupPreference: "auto",
    latencyProfile: "low_latency",
    maxSpreadBps: 60,
    maxQuoteAgeMs: 15000,
    universeSymbols: ["TSLA", "NVDA"],
    ...overrides
  });
}

export function makeEvidence(overrides: Partial<EvidencePack> = {}): EvidencePack {
  return EvidencePackSchema.parse({
    latestPrice: 100,
    accountBuyingPower: 50_000,
    marketSummary: "Fresh quote and borrow state are available.",
    operationalNotes: [],
    marketDataFeed: "iex",
    marketDataPolicy: {
      preferredFeed: "iex",
      activeFeed: "iex",
      fallbackApplied: false,
      liveStreaming: true,
      subscribedToStream: true,
      quoteSourceMode: "hybrid"
    },
    account: {
      accountNumber: "test-account",
      status: "ACTIVE",
      currency: "USD",
      multiplier: 2,
      buyingPower: 50_000,
      regtBuyingPower: 50_000,
      daytradingBuyingPower: 50_000,
      cash: 20_000,
      portfolioValue: 50_000,
      equity: 50_000,
      lastEquity: 49_000,
      lastMaintenanceMargin: 5_000,
      patternDayTrader: false,
      daytradeCount: 0,
      longMarketValue: 0,
      shortMarketValue: 0,
      tradingBlocked: false,
      accountBlocked: false,
      transfersBlocked: false,
      updatedAt: new Date().toISOString()
    },
    asset: {
      assetId: "asset-tsla",
      symbol: "TSLA",
      name: "Tesla",
      exchange: "NASDAQ",
      status: "active",
      tradable: true,
      marginable: true,
      shortable: true,
      easyToBorrow: true,
      fractionable: false,
      maintenanceMarginRequirement: 30,
      attributes: [],
      updatedAt: new Date().toISOString()
    },
    clock: {
      timestamp: new Date().toISOString(),
      isOpen: true,
      nextOpen: new Date(Date.now() + 86_400_000).toISOString(),
      nextClose: new Date(Date.now() + 28_800_000).toISOString()
    },
    position: null,
    recentOrders: [],
    quote: {
      symbol: "TSLA",
      bidPrice: 99.9,
      askPrice: 100.1,
      midPrice: 100,
      lastTradePrice: 100,
      minuteClose: 100,
      dayOpen: 104,
      dayHigh: 105,
      dayLow: 99,
      dayClose: 100,
      prevDayClose: 103,
      changeFromPrevClosePct: -2.91,
      intradayRangePositionPct: 0.2,
      spreadBps: 20,
      quoteTimestamp: new Date().toISOString(),
      tradeTimestamp: new Date().toISOString(),
      minuteTimestamp: new Date().toISOString(),
      quoteAgeMs: 500,
      sourceFeed: "iex",
      sourceMode: "hybrid",
      note: null
    },
    borrow: {
      shortable: true,
      easyToBorrow: true,
      eligibleToShort: true,
      maintenanceMarginRequirement: 30,
      overnightBorrowRisk: "low"
    },
    latency: {
      profile: "low_latency",
      maxSpreadBps: 60,
      maxQuoteAgeMs: 15000,
      quoteAgeMs: 500,
      spreadBps: 20,
      freshEnough: true,
      spreadWithinTolerance: true,
      entryReadiness: "ready"
    },
    scoutCandidates: [
      {
        symbol: "TSLA",
        lastPrice: 100,
        bidPrice: 99.9,
        askPrice: 100.1,
        spreadBps: 20,
        quoteAgeMs: 500,
        changeFromPrevClosePct: -2.91,
        intradayRangePositionPct: 0.2,
        shortable: true,
        easyToBorrow: true,
        score: 4.2,
        notes: []
      }
    ],
    ...overrides
  });
}

export function makeOrderPlan(overrides: Partial<OrderPlan> = {}): OrderPlan {
  return OrderPlanSchema.parse({
    symbol: "TSLA",
    side: "sell",
    action: "sell_to_open",
    notionalUsd: 500,
    orderType: "limit",
    timeInForce: "day",
    limitPrice: 99.9,
    extendedHours: false,
    rationale: "Short setup remains executable.",
    confidence: 0.61,
    setupType: "failed_rally",
    latencyProfile: "low_latency",
    maxSpreadBps: 60,
    maxQuoteAgeMs: 15000,
    entryReference: "Use bid-side execution discipline.",
    invalidation: "Cover on squeeze.",
    coverPlan: ["Cover on squeeze."],
    ...overrides
  });
}
