import { randomUUID } from "node:crypto";
import { appConfig } from "@mvp/config";
import { createShortScan as persistShortScan, listShortScans as loadShortScans } from "@mvp/db";
import {
  getAlpacaBatchMarketSnapshots,
  getAlpacaClock,
  listAlpacaShortableAssets
} from "@mvp/data";
import type {
  AlpacaAssetSnapshot,
  ShortScan,
  ShortScanCandidate,
  ShortScanOverview,
  ShortSetupType
} from "@mvp/domain";
import { ShortScanOverviewSchema, ShortScanSchema } from "@mvp/domain";

function chunk<T>(items: T[], size: number) {
  const output: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    output.push(items.slice(index, index + size));
  }
  return output;
}

function classifySetup(
  changeFromPrevClosePct: number | null,
  intradayRangePositionPct: number | null,
  maintenanceMarginRequirement: number | null
): ShortSetupType {
  if ((maintenanceMarginRequirement ?? 0) >= 60) {
    return "liquidity_crack";
  }
  if ((changeFromPrevClosePct ?? 0) <= -7) {
    return "catalyst_breakdown";
  }
  if ((changeFromPrevClosePct ?? 0) >= 6 && (intradayRangePositionPct ?? 100) <= 60) {
    return "failed_rally";
  }
  if ((changeFromPrevClosePct ?? 0) <= -4 && (intradayRangePositionPct ?? 100) <= 35) {
    return "earnings_deterioration";
  }
  return "overextended_breakdown";
}

function rankCandidate(asset: AlpacaAssetSnapshot, quote: Awaited<ReturnType<typeof getAlpacaBatchMarketSnapshots>>["quotes"][string]) {
  const scoreBreakdown: ShortScanCandidate["scoreBreakdown"] = [];
  const reasons: string[] = [];
  let score = 0;

  const addScore = (label: string, value: number, reason?: string) => {
    score += value;
    scoreBreakdown.push({ label, value: Number(value.toFixed(3)) });
    if (reason) {
      reasons.push(reason);
    }
  };

  const lastPrice = quote.lastTradePrice ?? quote.askPrice ?? quote.bidPrice ?? null;

  if (asset.shortable && asset.easyToBorrow) {
    addScore("borrow", 2.2, "Asset is shortable and easy to borrow.");
  }

  if (quote.spreadBps != null) {
    if (quote.spreadBps <= 12) {
      addScore("spread", 2, "Spread is exceptionally tight for a low-latency short entry.");
    } else if (quote.spreadBps <= appConfig.maxShortSpreadBps) {
      addScore("spread", 1.1, "Spread is inside the configured short-entry tolerance.");
    } else {
      addScore("spread", -2.4, "Spread is wider than the configured short-entry tolerance.");
    }
  }

  if (quote.quoteAgeMs != null) {
    if (quote.quoteAgeMs <= 2000) {
      addScore("quote_age", 1.5, "Quote is fresh enough for low-latency execution.");
    } else if (quote.quoteAgeMs <= appConfig.maxShortQuoteAgeMs) {
      addScore("quote_age", 0.6, "Quote is still usable but not especially fresh.");
    } else {
      addScore("quote_age", -1.8, "Quote is stale for the configured short-entry profile.");
    }
  }

  if (lastPrice != null) {
    if (lastPrice >= appConfig.shortScanMinPriceUsd && lastPrice <= appConfig.shortScanMaxPriceUsd) {
      addScore("price_band", 0.6, "Price sits inside the configured scan band.");
    } else {
      addScore("price_band", -1.5, "Price sits outside the configured scan band.");
    }
  }

  if (quote.changeFromPrevClosePct != null) {
    if (quote.changeFromPrevClosePct <= -6) {
      addScore("downside_catalyst", 1.8, "Name is already breaking down versus the previous close.");
    } else if (quote.changeFromPrevClosePct >= 6) {
      addScore("failed_rally", 1.2, "Name is extended enough to screen as a failed-rally candidate.");
    } else if (quote.changeFromPrevClosePct <= -3) {
      addScore("weak_tape", 0.9, "Name is weak enough to stay on the short watchlist.");
    }
  }

  if (quote.intradayRangePositionPct != null) {
    if (quote.intradayRangePositionPct <= 20) {
      addScore("range_position", 1.3, "Trading near session lows, which supports breakdown continuation.");
    } else if (quote.intradayRangePositionPct >= 80) {
      addScore("range_position", 0.8, "Trading near session highs, which can support a failed-rally short.");
    }
  }

  if ((asset.maintenanceMarginRequirement ?? 0) >= 50) {
    addScore(
      "margin_requirement",
      0.4,
      "Maintenance margin requirement is elevated, which often coincides with a riskier short profile."
    );
  }

  const readyForEntry =
    (quote.spreadBps == null || quote.spreadBps <= appConfig.maxShortSpreadBps) &&
    (quote.quoteAgeMs == null || quote.quoteAgeMs <= appConfig.maxShortQuoteAgeMs) &&
    lastPrice != null &&
    lastPrice >= appConfig.shortScanMinPriceUsd &&
    lastPrice <= appConfig.shortScanMaxPriceUsd;

  const setupType = classifySetup(
    quote.changeFromPrevClosePct,
    quote.intradayRangePositionPct,
    asset.maintenanceMarginRequirement
  );

  return {
    symbol: asset.symbol,
    rank: 0,
    score: Number(score.toFixed(3)),
    setupType,
    entryReadiness: readyForEntry ? "ready" : score > 1 ? "watch" : "blocked",
    lastPrice,
    bidPrice: quote.bidPrice,
    askPrice: quote.askPrice,
    spreadBps: quote.spreadBps,
    quoteAgeMs: quote.quoteAgeMs,
    changeFromPrevClosePct: quote.changeFromPrevClosePct,
    intradayRangePositionPct: quote.intradayRangePositionPct,
    shortable: asset.shortable,
    easyToBorrow: asset.easyToBorrow,
    marginable: asset.marginable,
    sourceTags: ["alpaca_assets", "market_snapshots"],
    scoreBreakdown,
    reasons
  } satisfies ShortScanCandidate;
}

async function buildMarketContext() {
  const clock = await getAlpacaClock();

  if (!clock) {
    return {
      isOpen: null,
      phase: "discovery" as const,
      summary:
        "Market status is unavailable. Treat screener results as research candidates until a fresh broker clock is available.",
      timestamp: null,
      nextOpen: null,
      nextClose: null
    };
  }

  if (clock.isOpen) {
    return {
      isOpen: true,
      phase: "execution" as const,
      summary:
        "Market is open. Fresh quotes can qualify candidates for low-latency short entries when spread and borrow checks pass.",
      timestamp: clock.timestamp,
      nextOpen: clock.nextOpen,
      nextClose: clock.nextClose
    };
  }

  return {
    isOpen: false,
    phase: "discovery" as const,
    summary:
      "Market is closed. Use this scan to build a short watchlist and launch analysis runs, then rescan during market hours before executing.",
    timestamp: clock.timestamp,
    nextOpen: clock.nextOpen,
    nextClose: clock.nextClose
  };
}

export async function runShortScan(source: ShortScan["source"] = "manual"): Promise<ShortScan> {
  const startedAt = Date.now();
  const notes: string[] = [];

  const universe = await listAlpacaShortableAssets(appConfig.shortScanMaxSymbols * 3);
  if (universe.length === 0) {
    const failed = ShortScanSchema.parse({
      id: randomUUID(),
      at: new Date().toISOString(),
      source,
      status: "failed",
      marketDataFeed: appConfig.alpacaMarketDataFeed,
      universeSize: 0,
      scannedSymbols: 0,
      candidateCount: 0,
      durationMs: Date.now() - startedAt,
      topCandidates: [],
      notes: ["No Alpaca shortable asset universe was available for the screener."],
      error: "Universe ingestion failed or returned no shortable assets."
    });
    await persistShortScan(failed);
    return failed;
  }

  const selectedUniverse = universe.slice(0, appConfig.shortScanMaxSymbols);
  const allQuotes: Record<string, Awaited<ReturnType<typeof getAlpacaBatchMarketSnapshots>>["quotes"][string]> =
    {};
  let feedUsed: "iex" | "sip" =
    appConfig.alpacaMarketDataFeed === "sip" ? "sip" : "iex";

  for (const symbols of chunk(
    selectedUniverse.map((asset) => asset.symbol),
    50
  )) {
    const batch = await getAlpacaBatchMarketSnapshots(symbols);
    feedUsed = batch.feedUsed;
    if (batch.note) {
      notes.push(batch.note);
    }
    Object.assign(allQuotes, batch.quotes);
  }

  const candidates = selectedUniverse
    .map((asset) => {
      const quote = allQuotes[asset.symbol];
      return quote ? rankCandidate(asset, quote) : null;
    })
    .filter((candidate): candidate is ShortScanCandidate => candidate != null)
    .sort((left, right) => right.score - left.score)
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1
    }));

  const readyCount = candidates.filter((candidate) => candidate.entryReadiness === "ready").length;
  const watchCount = candidates.filter((candidate) => candidate.entryReadiness === "watch").length;
  const blockedCount = candidates.filter((candidate) => candidate.entryReadiness === "blocked").length;

  const completed = ShortScanSchema.parse({
    id: randomUUID(),
    at: new Date().toISOString(),
    source,
    status: "completed",
    marketDataFeed: feedUsed,
    universeSize: universe.length,
    scannedSymbols: candidates.length,
    candidateCount: candidates.filter((candidate) => candidate.entryReadiness !== "blocked").length,
    readyCount,
    watchCount,
    blockedCount,
    durationMs: Date.now() - startedAt,
    topCandidates: candidates.slice(0, appConfig.shortScanTopCandidates),
    notes,
    error: null
  });

  await persistShortScan(completed);
  return completed;
}

export async function listShortScans(limit = 12) {
  return loadShortScans(limit);
}

export async function getShortScanOverview(limit = 12): Promise<ShortScanOverview> {
  const [recentScans, marketContext] = await Promise.all([
    loadShortScans(limit),
    buildMarketContext()
  ]);
  return ShortScanOverviewSchema.parse({
    generatedAt: new Date().toISOString(),
    latestScan: recentScans[0] ?? null,
    recentScans,
    marketContext
  });
}
