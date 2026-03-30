import {
  appConfig,
  hasAlpaca,
  resolveAlpacaMarketDataStreamUrl
} from "@mvp/config";
import type {
  AlpacaAccountSnapshot,
  AlpacaAssetSnapshot,
  AlpacaClockSnapshot,
  AlpacaOrderSnapshot,
  AlpacaPositionSnapshot,
  AlpacaTradeActivity,
  BrokerOrderSummary,
  EvidencePack,
  ShortScoutCandidate,
  SignalInput
} from "@mvp/domain";
import {
  AlpacaAccountSnapshotSchema,
  AlpacaAssetSnapshotSchema,
  AlpacaClockSchema,
  AlpacaOrderSnapshotSchema,
  AlpacaPositionSnapshotSchema,
  AlpacaTradeActivitySchema,
  BrokerOrderSummarySchema,
  resolveUniverseSymbols,
  ShortScoutCandidateSchema
} from "@mvp/domain";

type MarketSnapshotResult = {
  quote: EvidencePack["quote"];
  feedUsed: "iex" | "sip";
  note: string | null;
};

type BatchMarketSnapshotResult = {
  quotes: Record<string, NonNullable<EvidencePack["quote"]>>;
  feedUsed: "iex" | "sip";
  note: string | null;
};

type MarketDataFeed = "iex" | "sip";

type LiveQuote = NonNullable<EvidencePack["quote"]>;

type MarketStreamState = {
  socket: {
    addEventListener(type: string, handler: (...args: any[]) => void): void;
    close(): void;
    send(payload: string): void;
    readyState?: number;
  } | null;
  started: boolean;
  connected: boolean;
  preferredFeed: MarketDataFeed;
  activeFeed: MarketDataFeed;
  fallbackApplied: boolean;
  desiredSymbols: Set<string>;
  subscribedSymbols: Set<string>;
};

const liveQuoteCache = new Map<string, LiveQuote>();
const marketStreamState: MarketStreamState = {
  socket: null,
  started: false,
  connected: false,
  preferredFeed: appConfig.alpacaMarketDataFeed as MarketDataFeed,
  activeFeed: appConfig.alpacaMarketDataFeed as MarketDataFeed,
  fallbackApplied: false,
  desiredSymbols: new Set<string>(),
  subscribedSymbols: new Set<string>()
};

function normalizeSymbols(symbols: string[]) {
  return [...new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))];
}

function getMarketDataFeedPreferenceOrder(): MarketDataFeed[] {
  if (
    appConfig.alpacaMarketDataFeed === "sip" &&
    appConfig.alpacaMarketDataFallbackEnabled
  ) {
    return ["sip", "iex"];
  }

  return [appConfig.alpacaMarketDataFeed as MarketDataFeed];
}

function markStreamQuote(
  symbol: string,
  patch: Partial<LiveQuote> & Pick<LiveQuote, "symbol" | "sourceFeed">
) {
  const previous = liveQuoteCache.get(symbol);
  const next: LiveQuote = {
    symbol,
    bidPrice: patch.bidPrice ?? previous?.bidPrice ?? null,
    askPrice: patch.askPrice ?? previous?.askPrice ?? null,
    midPrice:
      patch.midPrice ??
      previous?.midPrice ??
      computeMidPrice(
        patch.bidPrice ?? previous?.bidPrice ?? null,
        patch.askPrice ?? previous?.askPrice ?? null
      ),
    lastTradePrice: patch.lastTradePrice ?? previous?.lastTradePrice ?? null,
    minuteClose: patch.minuteClose ?? previous?.minuteClose ?? null,
    dayOpen: patch.dayOpen ?? previous?.dayOpen ?? null,
    dayHigh: patch.dayHigh ?? previous?.dayHigh ?? null,
    dayLow: patch.dayLow ?? previous?.dayLow ?? null,
    dayClose: patch.dayClose ?? previous?.dayClose ?? null,
    prevDayClose: patch.prevDayClose ?? previous?.prevDayClose ?? null,
    changeFromPrevClosePct: patch.changeFromPrevClosePct ?? previous?.changeFromPrevClosePct ?? null,
    intradayRangePositionPct:
      patch.intradayRangePositionPct ?? previous?.intradayRangePositionPct ?? null,
    spreadBps:
      patch.spreadBps ??
      previous?.spreadBps ??
      computeSpreadBps(
        patch.bidPrice ?? previous?.bidPrice ?? null,
        patch.askPrice ?? previous?.askPrice ?? null
      ),
    quoteTimestamp: patch.quoteTimestamp ?? previous?.quoteTimestamp ?? null,
    tradeTimestamp: patch.tradeTimestamp ?? previous?.tradeTimestamp ?? null,
    minuteTimestamp: patch.minuteTimestamp ?? previous?.minuteTimestamp ?? null,
    quoteAgeMs:
      patch.quoteAgeMs ??
      computeQuoteAgeMs(patch.quoteTimestamp ?? previous?.quoteTimestamp ?? null),
    sourceFeed: patch.sourceFeed,
    sourceMode: previous ? "hybrid" : "stream",
    note: patch.note ?? previous?.note ?? null
  };
  liveQuoteCache.set(symbol, next);
}

function getLiveMarketQuote(symbol: string): LiveQuote | null {
  const quote = liveQuoteCache.get(symbol.trim().toUpperCase());
  if (!quote) {
    return null;
  }

  return {
    ...quote,
    quoteAgeMs: computeQuoteAgeMs(quote.quoteTimestamp)
  };
}

function buildMarketDataPolicy(
  activeFeed: MarketDataFeed,
  options?: { subscribedToStream?: boolean; quoteSourceMode?: LiveQuote["sourceMode"] }
) {
  return {
    preferredFeed: appConfig.alpacaMarketDataFeed as MarketDataFeed,
    activeFeed,
    fallbackApplied:
      activeFeed !== appConfig.alpacaMarketDataFeed || marketStreamState.fallbackApplied,
    liveStreaming: marketStreamState.started,
    subscribedToStream: options?.subscribedToStream ?? false,
    quoteSourceMode: options?.quoteSourceMode ?? "snapshot"
  } as const;
}

function alpacaHeaders() {
  return {
    "APCA-API-KEY-ID": appConfig.alpacaApiKey,
    "APCA-API-SECRET-KEY": appConfig.alpacaSecretKey
  };
}

async function fetchJson(url: string, init: RequestInit) {
  const response = await fetch(url, init);
  if (!response.ok) {
    const raw = await response.text().catch(() => "");
    throw new Error(`Request failed: ${response.status} ${response.statusText}${raw ? ` - ${raw}` : ""}`);
  }
  return response.json();
}

async function alpacaTradingRequest(resourcePath: string) {
  return fetchJson(`${appConfig.alpacaBaseUrl}${resourcePath}`, {
    headers: alpacaHeaders(),
    cache: "no-store"
  });
}

async function alpacaDataRequest(resourcePath: string) {
  return fetchJson(`https://data.alpaca.markets${resourcePath}`, {
    headers: alpacaHeaders(),
    cache: "no-store"
  });
}

function numberOrNull(value: unknown): number | null {
  if (value == null || value === "") {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function positiveNumberOrNull(value: unknown): number | null {
  const parsed = numberOrNull(value);
  return parsed != null && parsed > 0 ? parsed : null;
}

function numberOrZero(value: unknown): number {
  return numberOrNull(value) ?? 0;
}

function stringOrNull(value: unknown): string | null {
  if (value == null || value === "") {
    return null;
  }
  return String(value);
}

function toIsoString(value: unknown): string | null {
  if (value == null || value === "") {
    return null;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
  }

  if (typeof value === "number") {
    const milliseconds = value > 10_000_000_000 ? value / 1_000_000 : value * 1000;
    return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : null;
  }

  return null;
}

function computeSpreadBps(bidPrice: number | null, askPrice: number | null) {
  if (bidPrice == null || askPrice == null || bidPrice <= 0 || askPrice <= 0) {
    return null;
  }
  const mid = (bidPrice + askPrice) / 2;
  if (mid <= 0) {
    return null;
  }
  return Number((((askPrice - bidPrice) / mid) * 10_000).toFixed(2));
}

function computeMidPrice(bidPrice: number | null, askPrice: number | null) {
  if (bidPrice == null || askPrice == null) {
    return null;
  }
  return Number(((bidPrice + askPrice) / 2).toFixed(4));
}

function computeChangeFromPrevClose(lastPrice: number | null, prevClose: number | null) {
  if (lastPrice == null || prevClose == null || prevClose <= 0) {
    return null;
  }
  return Number((((lastPrice - prevClose) / prevClose) * 100).toFixed(3));
}

function computeRangePosition(
  lastPrice: number | null,
  dayLow: number | null,
  dayHigh: number | null
) {
  if (
    lastPrice == null ||
    dayLow == null ||
    dayHigh == null ||
    dayHigh <= dayLow ||
    lastPrice < dayLow ||
    lastPrice > dayHigh
  ) {
    return null;
  }

  return Number((((lastPrice - dayLow) / (dayHigh - dayLow)) * 100).toFixed(2));
}

function computeQuoteAgeMs(quoteTimestamp: string | null) {
  if (!quoteTimestamp) {
    return null;
  }
  const parsed = Date.parse(quoteTimestamp);
  return Number.isFinite(parsed) ? Math.max(0, Date.now() - parsed) : null;
}

function buildQuoteFromSnapshotPayload(
  symbol: string,
  payload: Record<string, unknown>,
  feed: "iex" | "sip"
) {
  const latestQuote = (payload.latestQuote ?? {}) as Record<string, unknown>;
  const latestTrade = (payload.latestTrade ?? {}) as Record<string, unknown>;
  const minuteBar = (payload.minuteBar ?? {}) as Record<string, unknown>;
  const dailyBar = (payload.dailyBar ?? {}) as Record<string, unknown>;
  const prevDailyBar = (payload.prevDailyBar ?? {}) as Record<string, unknown>;

  const bidPrice = positiveNumberOrNull(latestQuote.bp);
  const askPrice = positiveNumberOrNull(latestQuote.ap);
  const lastTradePrice = positiveNumberOrNull(latestTrade.p);
  const quoteTimestamp = toIsoString(latestQuote.t);

  return {
    symbol,
    bidPrice,
    askPrice,
    midPrice: computeMidPrice(bidPrice, askPrice),
    lastTradePrice,
    minuteClose: positiveNumberOrNull(minuteBar.c),
    dayOpen: positiveNumberOrNull(dailyBar.o),
    dayHigh: positiveNumberOrNull(dailyBar.h),
    dayLow: positiveNumberOrNull(dailyBar.l),
    dayClose: positiveNumberOrNull(dailyBar.c),
    prevDayClose: positiveNumberOrNull(prevDailyBar.c),
    changeFromPrevClosePct: computeChangeFromPrevClose(
      lastTradePrice ?? askPrice ?? bidPrice,
      numberOrNull(prevDailyBar.c)
    ),
    intradayRangePositionPct: computeRangePosition(
      lastTradePrice ?? askPrice ?? bidPrice,
      numberOrNull(dailyBar.l),
      numberOrNull(dailyBar.h)
    ),
    spreadBps: computeSpreadBps(bidPrice, askPrice),
    quoteTimestamp,
    tradeTimestamp: toIsoString(latestTrade.t),
    minuteTimestamp: toIsoString(minuteBar.t),
    quoteAgeMs: computeQuoteAgeMs(quoteTimestamp),
    sourceFeed: feed,
    sourceMode: "snapshot",
    note: null
  } satisfies NonNullable<EvidencePack["quote"]>;
}

function mergeSnapshotWithLiveQuote(
  symbol: string,
  snapshotQuote: EvidencePack["quote"],
  feedUsed: MarketDataFeed
): MarketSnapshotResult {
  const liveQuote = getLiveMarketQuote(symbol);
  if (!snapshotQuote && !liveQuote) {
    return {
      quote: null,
      feedUsed,
      note: null
    };
  }

  if (!snapshotQuote && liveQuote) {
    return {
      quote: {
        ...liveQuote,
        sourceMode: "stream"
      },
      feedUsed: liveQuote.sourceFeed,
      note: null
    };
  }

  if (!snapshotQuote) {
    return {
      quote: null,
      feedUsed,
      note: null
    };
  }

  if (!liveQuote) {
    return {
      quote: snapshotQuote,
      feedUsed,
      note: null
    };
  }

  return {
    quote: {
      ...snapshotQuote,
      bidPrice: liveQuote.bidPrice ?? snapshotQuote.bidPrice,
      askPrice: liveQuote.askPrice ?? snapshotQuote.askPrice,
      midPrice: liveQuote.midPrice ?? snapshotQuote.midPrice,
      lastTradePrice: liveQuote.lastTradePrice ?? snapshotQuote.lastTradePrice,
      changeFromPrevClosePct:
        computeChangeFromPrevClose(
          liveQuote.lastTradePrice ?? liveQuote.askPrice ?? liveQuote.bidPrice ?? snapshotQuote.lastTradePrice,
          snapshotQuote.prevDayClose
        ) ?? snapshotQuote.changeFromPrevClosePct,
      spreadBps: liveQuote.spreadBps ?? snapshotQuote.spreadBps,
      quoteTimestamp: liveQuote.quoteTimestamp ?? snapshotQuote.quoteTimestamp,
      tradeTimestamp: liveQuote.tradeTimestamp ?? snapshotQuote.tradeTimestamp,
      quoteAgeMs: liveQuote.quoteAgeMs ?? snapshotQuote.quoteAgeMs,
      sourceFeed: liveQuote.sourceFeed,
      sourceMode: "hybrid",
      note: liveQuote.note ?? snapshotQuote.note
    },
    feedUsed: liveQuote.sourceFeed,
    note: null
  };
}

function flushMarketDataSubscriptions() {
  if (!marketStreamState.connected || !marketStreamState.socket) {
    return;
  }

  const desired = [...marketStreamState.desiredSymbols];
  const current = [...marketStreamState.subscribedSymbols];
  const toSubscribe = desired.filter((symbol) => !marketStreamState.subscribedSymbols.has(symbol));
  const toUnsubscribe = current.filter((symbol) => !marketStreamState.desiredSymbols.has(symbol));

  if (toSubscribe.length > 0) {
    marketStreamState.socket.send(
      JSON.stringify({
        action: "subscribe",
        quotes: toSubscribe,
        trades: toSubscribe
      })
    );
    for (const symbol of toSubscribe) {
      marketStreamState.subscribedSymbols.add(symbol);
    }
  }

  if (toUnsubscribe.length > 0) {
    marketStreamState.socket.send(
      JSON.stringify({
        action: "unsubscribe",
        quotes: toUnsubscribe,
        trades: toUnsubscribe
      })
    );
    for (const symbol of toUnsubscribe) {
      marketStreamState.subscribedSymbols.delete(symbol);
      liveQuoteCache.delete(symbol);
    }
  }
}

function handleMarketDataEnvelope(message: Record<string, unknown>) {
  const type = String(message.T ?? "");
  if (type === "success" || type === "subscription") {
    if (type === "success" && String(message.msg ?? "") === "authenticated") {
      console.log(
        `[data] Alpaca market data stream authenticated on ${marketStreamState.activeFeed.toUpperCase()}.`
      );
    }
    if (type === "subscription") {
      console.log(
        `[data] Alpaca market data subscription updated for ${
          [...marketStreamState.desiredSymbols].join(", ") || "no symbols"
        }.`
      );
    }
    flushMarketDataSubscriptions();
    return;
  }

  if (type === "error") {
    const detail = `${String(message.msg ?? message.message ?? "")}`.toLowerCase();
    if (
      detail.includes("subscription") ||
      detail.includes("permission") ||
      detail.includes("not allowed")
    ) {
      const feeds = getMarketDataFeedPreferenceOrder();
      if (
        marketStreamState.activeFeed === "sip" &&
        feeds.includes("iex") &&
        appConfig.alpacaMarketDataFallbackEnabled
      ) {
        marketStreamState.fallbackApplied = true;
        marketStreamState.socket?.close();
      }
    }
    return;
  }

  if (type === "q") {
    const symbol = String(message.S ?? "").toUpperCase();
    const bidPrice = positiveNumberOrNull(message.bp);
    const askPrice = positiveNumberOrNull(message.ap);
    const quoteTimestamp = toIsoString(message.t);
    markStreamQuote(symbol, {
      symbol,
      bidPrice,
      askPrice,
      midPrice: computeMidPrice(bidPrice, askPrice),
      spreadBps: computeSpreadBps(bidPrice, askPrice),
      quoteTimestamp,
      quoteAgeMs: computeQuoteAgeMs(quoteTimestamp),
      sourceFeed: marketStreamState.activeFeed,
      note: null
    });
    return;
  }

  if (type === "t") {
    const symbol = String(message.S ?? "").toUpperCase();
    const tradeTimestamp = toIsoString(message.t);
    markStreamQuote(symbol, {
      symbol,
      lastTradePrice: positiveNumberOrNull(message.p),
      tradeTimestamp,
      sourceFeed: marketStreamState.activeFeed,
      note: null
    });
  }
}

function startMarketDataConnection(feedIndex = 0) {
  if (!hasAlpaca()) {
    return;
  }

  const feedOrder = getMarketDataFeedPreferenceOrder();
  const nextFeed = feedOrder[Math.min(feedIndex, feedOrder.length - 1)];
  marketStreamState.activeFeed = nextFeed;

  const WebSocketImpl = (globalThis as { WebSocket?: new (url: string) => any }).WebSocket;
  if (!WebSocketImpl) {
    console.warn("[data] WebSocket is not available; Alpaca market data streaming disabled.");
    return;
  }

  const url = resolveAlpacaMarketDataStreamUrl(nextFeed);
  console.log(`[data] connecting to Alpaca market data stream at ${url}`);
  const socket = new WebSocketImpl(url);
  marketStreamState.socket = socket;
  marketStreamState.connected = false;
  marketStreamState.subscribedSymbols.clear();

  socket.addEventListener("open", () => {
    console.log("[data] Alpaca market data stream socket opened.");
    socket.send(
      JSON.stringify({
        action: "auth",
        key: appConfig.alpacaApiKey,
        secret: appConfig.alpacaSecretKey
      })
    );
  });

  socket.addEventListener("message", (event: { data: unknown }) => {
    try {
      const raw =
        typeof event.data === "string"
          ? event.data
          : Buffer.isBuffer(event.data)
            ? event.data.toString("utf8")
            : "";
      if (!raw) {
        return;
      }

      const parsed = JSON.parse(raw) as Array<Record<string, unknown>> | Record<string, unknown>;
      const messages = Array.isArray(parsed) ? parsed : [parsed];
      for (const message of messages) {
        if (String(message.T ?? "") === "success" && String(message.msg ?? "") === "authenticated") {
          marketStreamState.connected = true;
        }
        handleMarketDataEnvelope(message);
      }
    } catch (error) {
      console.error("[data] failed to parse Alpaca market data message", error);
    }
  });

  socket.addEventListener("close", () => {
    marketStreamState.connected = false;
    marketStreamState.socket = null;
    setTimeout(() => {
      const fallbackIndex =
        marketStreamState.fallbackApplied && nextFeed === "sip" && feedOrder.includes("iex")
          ? feedOrder.indexOf("iex")
          : feedOrder.indexOf(nextFeed);
      startMarketDataConnection(fallbackIndex === -1 ? 0 : fallbackIndex);
    }, appConfig.alpacaReconcileIntervalMs);
  });

  socket.addEventListener("error", (error: unknown) => {
    console.error("[data] Alpaca market data stream error", error);
  });
}

export function startAlpacaMarketDataStream() {
  if (marketStreamState.started || !hasAlpaca()) {
    return;
  }

  marketStreamState.started = true;
  startMarketDataConnection(0);
}

export function refreshAlpacaMarketDataSubscriptions(symbols: string[]) {
  marketStreamState.desiredSymbols = new Set(normalizeSymbols(symbols));
  flushMarketDataSubscriptions();
}

function mapOrderSnapshot(item: Record<string, unknown>): AlpacaOrderSnapshot {
  return AlpacaOrderSnapshotSchema.parse({
    id: String(item.id ?? ""),
    clientOrderId: stringOrNull(item.client_order_id),
    symbol: String(item.symbol ?? ""),
    side: (item.side as "buy" | "sell" | undefined) ?? "buy",
    status: String(item.status ?? "unknown"),
    type: String(item.type ?? "unknown"),
    timeInForce: String(item.time_in_force ?? ""),
    orderClass: stringOrNull(item.order_class),
    qty: numberOrNull(item.qty),
    notionalUsd: numberOrNull(item.notional),
    filledQty: numberOrNull(item.filled_qty),
    filledAvgPrice: numberOrNull(item.filled_avg_price),
    limitPrice: numberOrNull(item.limit_price),
    stopPrice: numberOrNull(item.stop_price),
    extendedHours: item.extended_hours == null ? null : Boolean(item.extended_hours),
    submittedAt: stringOrNull(item.submitted_at),
    filledAt: stringOrNull(item.filled_at),
    cancelRequestedAt: stringOrNull(item.cancel_requested_at),
    canceledAt: stringOrNull(item.canceled_at),
    expiredAt: stringOrNull(item.expired_at),
    failedAt: stringOrNull(item.failed_at),
    replacedAt: stringOrNull(item.replaced_at),
    replacedBy: stringOrNull(item.replaced_by),
    replaces: stringOrNull(item.replaces),
    updatedAt:
      stringOrNull(item.updated_at) ??
      stringOrNull(item.submitted_at) ??
      new Date().toISOString(),
    raw: item
  });
}

function mapBrokerOrderSummary(item: Record<string, unknown>): BrokerOrderSummary {
  return BrokerOrderSummarySchema.parse({
    id: String(item.id ?? ""),
    clientOrderId: stringOrNull(item.client_order_id),
    symbol: String(item.symbol ?? ""),
    side: (item.side as "buy" | "sell" | undefined) ?? "buy",
    type: String(item.type ?? ""),
    status: String(item.status ?? ""),
    timeInForce: String(item.time_in_force ?? ""),
    limitPrice: numberOrNull(item.limit_price),
    stopPrice: numberOrNull(item.stop_price),
    extendedHours: item.extended_hours == null ? null : Boolean(item.extended_hours),
    submittedAt: stringOrNull(item.submitted_at),
    filledAt: stringOrNull(item.filled_at),
    filledQty: numberOrNull(item.filled_qty),
    filledAvgPrice: numberOrNull(item.filled_avg_price),
    notionalUsd: numberOrNull(item.notional),
    qty: numberOrNull(item.qty),
    cancelRequestedAt: stringOrNull(item.cancel_requested_at),
    replacedAt: stringOrNull(item.replaced_at),
    replacedBy: stringOrNull(item.replaced_by),
    replaces: stringOrNull(item.replaces),
    updatedAt:
      stringOrNull(item.updated_at) ??
      stringOrNull(item.submitted_at) ??
      new Date().toISOString()
  });
}

function mapTradeActivity(item: Record<string, unknown>): AlpacaTradeActivity {
  return AlpacaTradeActivitySchema.parse({
    id: String(item.id ?? ""),
    activityType: String(item.activity_type ?? "FILL"),
    orderId: stringOrNull(item.order_id),
    symbol: String(item.symbol ?? ""),
    side: (item.side as "buy" | "sell" | undefined) ?? "buy",
    qty: numberOrZero(item.qty),
    price: numberOrZero(item.price),
    cumQty: numberOrNull(item.cum_qty),
    leavesQty: numberOrNull(item.leaves_qty),
    type: String(item.type ?? "fill"),
    transactionTime: String(item.transaction_time ?? new Date().toISOString()),
    raw: item
  });
}

async function getLatestMarketSnapshot(symbol: string): Promise<MarketSnapshotResult> {
  const streamedQuote = getLiveMarketQuote(symbol);
  if (!hasAlpaca()) {
    return {
      quote: streamedQuote,
      feedUsed:
        streamedQuote?.sourceFeed ?? (appConfig.alpacaMarketDataFeed as "iex" | "sip"),
      note: "Alpaca credentials are not configured."
    };
  }

  const feeds = getMarketDataFeedPreferenceOrder();

  for (const feed of feeds) {
    try {
      const json = (await alpacaDataRequest(
        `/v2/stocks/${encodeURIComponent(symbol)}/snapshot?feed=${feed}`
      )) as Record<string, unknown>;
      const merged = mergeSnapshotWithLiveQuote(
        symbol,
        buildQuoteFromSnapshotPayload(symbol, json, feed),
        feed
      );

      return {
        quote: merged.quote,
        feedUsed: merged.feedUsed,
        note:
          feed !== appConfig.alpacaMarketDataFeed
            ? `Configured ${appConfig.alpacaMarketDataFeed.toUpperCase()} feed was unavailable, so evidence fell back to ${feed.toUpperCase()}.`
            : merged.note
      };
    } catch (error) {
      if (feed === feeds[feeds.length - 1]) {
        return {
          quote: streamedQuote,
          feedUsed: streamedQuote?.sourceFeed ?? feed,
          note: error instanceof Error ? error.message : "Latest market snapshot request failed."
        };
      }
    }
  }

  return {
    quote: streamedQuote,
    feedUsed:
      streamedQuote?.sourceFeed ?? (appConfig.alpacaMarketDataFeed as "iex" | "sip"),
    note: "Latest market snapshot request did not return a usable response."
  };
}

export async function getAlpacaBatchMarketSnapshots(
  symbols: string[]
): Promise<BatchMarketSnapshotResult> {
  if (!hasAlpaca() || symbols.length === 0) {
    return {
      quotes: {},
      feedUsed: appConfig.alpacaMarketDataFeed as "iex" | "sip",
      note: hasAlpaca() ? null : "Alpaca credentials are not configured."
    };
  }

  const normalizedSymbols = normalizeSymbols(symbols);
  const feeds = getMarketDataFeedPreferenceOrder();

  for (const feed of feeds) {
    try {
      const json = (await alpacaDataRequest(
        `/v2/stocks/snapshots?symbols=${encodeURIComponent(normalizedSymbols.join(","))}&feed=${feed}`
      )) as Record<string, unknown>;
      const snapshots = (
        json.snapshots && typeof json.snapshots === "object" && !Array.isArray(json.snapshots)
          ? json.snapshots
          : json
      ) as Record<string, Record<string, unknown>>;
      const quotes = Object.entries(snapshots).reduce<Record<string, NonNullable<EvidencePack["quote"]>>>(
        (accumulator, [symbol, payload]) => {
          if (
            payload &&
            typeof payload === "object" &&
            ("latestQuote" in payload ||
              "latestTrade" in payload ||
              "minuteBar" in payload ||
              "dailyBar" in payload ||
              "prevDailyBar" in payload)
          ) {
            accumulator[symbol] = buildQuoteFromSnapshotPayload(symbol, payload, feed);
          }
          return accumulator;
        },
        {}
      );

      return {
        quotes,
        feedUsed: feed,
        note:
          feed !== appConfig.alpacaMarketDataFeed
            ? `Configured ${appConfig.alpacaMarketDataFeed.toUpperCase()} feed was unavailable, so screener data fell back to ${feed.toUpperCase()}.`
            : null
      };
    } catch (error) {
      if (feed === feeds[feeds.length - 1]) {
        return {
          quotes: {},
          feedUsed: feed,
          note: error instanceof Error ? error.message : "Batch market snapshot request failed."
        };
      }
    }
  }

  return {
    quotes: {},
    feedUsed: appConfig.alpacaMarketDataFeed as "iex" | "sip",
    note: "Batch market snapshot request did not return usable data."
  };
}

function scoreScoutCandidate(candidate: ShortScoutCandidate) {
  let score = 0;
  if (candidate.shortable) score += 1.1;
  if (candidate.easyToBorrow) score += 1.25;
  if (candidate.spreadBps != null) {
    score += candidate.spreadBps <= 25 ? 1.5 : candidate.spreadBps <= 60 ? 0.6 : -1.25;
  }
  if (candidate.quoteAgeMs != null) {
    score += candidate.quoteAgeMs <= 4000 ? 0.9 : candidate.quoteAgeMs <= 15000 ? 0.3 : -1;
  }
  if (candidate.changeFromPrevClosePct != null) {
    score += candidate.changeFromPrevClosePct <= -3 ? 1.5 : candidate.changeFromPrevClosePct >= 8 ? 0.9 : 0;
  }
  if (candidate.intradayRangePositionPct != null) {
    score += candidate.intradayRangePositionPct <= 25 ? 0.75 : candidate.intradayRangePositionPct >= 85 ? 0.5 : 0;
  }
  return Number(score.toFixed(3));
}

async function buildScoutCandidate(symbol: string): Promise<ShortScoutCandidate> {
  const [snapshotResult, asset] = await Promise.all([
    getLatestMarketSnapshot(symbol),
    getAlpacaAssetSnapshot(symbol)
  ]);

  const notes: string[] = [];
  if (snapshotResult.note) {
    notes.push(snapshotResult.note);
  }
  if (!asset?.shortable) {
    notes.push("Asset is not currently marked shortable.");
  }
  if (!asset?.easyToBorrow) {
    notes.push("Asset is not currently marked easy_to_borrow.");
  }

  const candidate = ShortScoutCandidateSchema.parse({
    symbol,
    lastPrice:
      snapshotResult.quote?.lastTradePrice ??
      snapshotResult.quote?.askPrice ??
      snapshotResult.quote?.bidPrice ??
      null,
    bidPrice: snapshotResult.quote?.bidPrice ?? null,
    askPrice: snapshotResult.quote?.askPrice ?? null,
    spreadBps: snapshotResult.quote?.spreadBps ?? null,
    quoteAgeMs: snapshotResult.quote?.quoteAgeMs ?? null,
    changeFromPrevClosePct: snapshotResult.quote?.changeFromPrevClosePct ?? null,
    intradayRangePositionPct: snapshotResult.quote?.intradayRangePositionPct ?? null,
    shortable: asset?.shortable ?? null,
    easyToBorrow: asset?.easyToBorrow ?? null,
    score: 0,
    notes
  });

  return {
    ...candidate,
    score: scoreScoutCandidate(candidate)
  };
}

export async function getAlpacaAccountSnapshot(): Promise<AlpacaAccountSnapshot | null> {
  if (!hasAlpaca()) {
    return null;
  }

  try {
    const json = await alpacaTradingRequest("/v2/account");
    return AlpacaAccountSnapshotSchema.parse({
      accountNumber: String(json.account_number ?? ""),
      status: String(json.status ?? "UNKNOWN"),
      currency: String(json.currency ?? "USD"),
      multiplier: numberOrNull(json.multiplier),
      buyingPower: numberOrZero(json.buying_power),
      regtBuyingPower: numberOrNull(json.regt_buying_power),
      daytradingBuyingPower: numberOrNull(json.daytrading_buying_power),
      cash: numberOrZero(json.cash),
      portfolioValue: numberOrZero(json.portfolio_value),
      equity: numberOrZero(json.equity),
      lastEquity: numberOrNull(json.last_equity),
      lastMaintenanceMargin: numberOrNull(json.last_maintenance_margin),
      patternDayTrader: json.pattern_day_trader == null ? null : Boolean(json.pattern_day_trader),
      daytradeCount: numberOrNull(json.daytrade_count),
      longMarketValue: numberOrNull(json.long_market_value),
      shortMarketValue: numberOrNull(json.short_market_value),
      tradingBlocked: Boolean(json.trading_blocked ?? false),
      accountBlocked: Boolean(json.account_blocked ?? false),
      transfersBlocked: Boolean(json.transfers_blocked ?? false),
      updatedAt: new Date().toISOString()
    });
  } catch {
    return null;
  }
}

export async function getBuyingPower(): Promise<number | null> {
  const account = await getAlpacaAccountSnapshot();
  return account?.buyingPower ?? null;
}

export async function getAlpacaAssetSnapshot(symbol: string): Promise<AlpacaAssetSnapshot | null> {
  if (!hasAlpaca()) {
    return null;
  }

  try {
    const json = await alpacaTradingRequest(`/v2/assets/${encodeURIComponent(symbol)}`);
    return AlpacaAssetSnapshotSchema.parse({
      assetId: stringOrNull(json.id),
      symbol: String(json.symbol ?? symbol),
      name: stringOrNull(json.name),
      exchange: stringOrNull(json.exchange),
      status: String(json.status ?? "unknown"),
      tradable: Boolean(json.tradable ?? false),
      marginable: json.marginable == null ? null : Boolean(json.marginable),
      shortable: json.shortable == null ? null : Boolean(json.shortable),
      easyToBorrow: json.easy_to_borrow == null ? null : Boolean(json.easy_to_borrow),
      fractionable: json.fractionable == null ? null : Boolean(json.fractionable),
      maintenanceMarginRequirement: numberOrNull(json.maintenance_margin_requirement),
      attributes: Array.isArray(json.attributes) ? json.attributes.map(String) : [],
      updatedAt: new Date().toISOString()
    });
  } catch {
    return null;
  }
}

export async function listAlpacaShortableAssets(limit = appConfig.shortScanMaxSymbols * 3) {
  if (!hasAlpaca()) {
    return [] as AlpacaAssetSnapshot[];
  }

  try {
    const json = (await alpacaTradingRequest(
      "/v2/assets?status=active&asset_class=us_equity"
    )) as Array<Record<string, unknown>>;

    return json
      .map((item) =>
        AlpacaAssetSnapshotSchema.parse({
          assetId: stringOrNull(item.id),
          symbol: String(item.symbol ?? ""),
          name: stringOrNull(item.name),
          exchange: stringOrNull(item.exchange),
          status: String(item.status ?? "unknown"),
          tradable: Boolean(item.tradable ?? false),
          marginable: item.marginable == null ? null : Boolean(item.marginable),
          shortable: item.shortable == null ? null : Boolean(item.shortable),
          easyToBorrow: item.easy_to_borrow == null ? null : Boolean(item.easy_to_borrow),
          fractionable: item.fractionable == null ? null : Boolean(item.fractionable),
          maintenanceMarginRequirement: numberOrNull(item.maintenance_margin_requirement),
          attributes: Array.isArray(item.attributes) ? item.attributes.map(String) : [],
          updatedAt: new Date().toISOString()
        })
      )
      .filter(
        (asset) =>
          asset.tradable &&
          asset.marginable !== false &&
          asset.shortable === true &&
          asset.easyToBorrow === true &&
          asset.status.toLowerCase() === "active"
      )
      .sort((left, right) => left.symbol.localeCompare(right.symbol))
      .slice(0, limit);
  } catch {
    return [] as AlpacaAssetSnapshot[];
  }
}

export async function getAlpacaClock(): Promise<AlpacaClockSnapshot | null> {
  if (!hasAlpaca()) {
    return null;
  }

  try {
    const json = await alpacaTradingRequest("/v2/clock");
    return AlpacaClockSchema.parse({
      timestamp: String(json.timestamp ?? new Date().toISOString()),
      isOpen: Boolean(json.is_open ?? false),
      nextOpen: String(json.next_open ?? new Date().toISOString()),
      nextClose: String(json.next_close ?? new Date().toISOString())
    });
  } catch {
    return null;
  }
}

export async function getAlpacaPosition(symbol: string): Promise<AlpacaPositionSnapshot | null> {
  if (!hasAlpaca()) {
    return null;
  }

  try {
    const json = (await alpacaTradingRequest(`/v2/positions/${encodeURIComponent(symbol)}`)) as Record<
      string,
      unknown
    >;
    return AlpacaPositionSnapshotSchema.parse({
      assetId: stringOrNull(json.asset_id),
      symbol: String(json.symbol ?? symbol),
      side: (json.side as "long" | "short" | undefined) ?? null,
      qty: numberOrZero(json.qty),
      avgEntryPrice: numberOrNull(json.avg_entry_price),
      marketValue: numberOrNull(json.market_value),
      unrealizedPl: numberOrNull(json.unrealized_pl),
      unrealizedPlPercent: numberOrNull(json.unrealized_plpc),
      currentPrice: numberOrNull(json.current_price),
      updatedAt: new Date().toISOString()
    });
  } catch {
    return null;
  }
}

export async function listAlpacaPositions(): Promise<AlpacaPositionSnapshot[]> {
  if (!hasAlpaca()) {
    return [];
  }

  try {
    const json = (await alpacaTradingRequest("/v2/positions")) as Array<Record<string, unknown>>;
    return json.map((item) =>
      AlpacaPositionSnapshotSchema.parse({
        assetId: stringOrNull(item.asset_id),
        symbol: String(item.symbol ?? ""),
        side: (item.side as "long" | "short" | undefined) ?? null,
        qty: numberOrZero(item.qty),
        avgEntryPrice: numberOrNull(item.avg_entry_price),
        marketValue: numberOrNull(item.market_value),
        unrealizedPl: numberOrNull(item.unrealized_pl),
        unrealizedPlPercent: numberOrNull(item.unrealized_plpc),
        currentPrice: numberOrNull(item.current_price),
        updatedAt: new Date().toISOString()
      })
    );
  } catch {
    return [];
  }
}

export async function getAlpacaOrderById(orderId: string): Promise<AlpacaOrderSnapshot | null> {
  if (!hasAlpaca()) {
    return null;
  }

  try {
    const json = (await alpacaTradingRequest(`/v2/orders/${encodeURIComponent(orderId)}`)) as Record<
      string,
      unknown
    >;
    return mapOrderSnapshot(json);
  } catch {
    return null;
  }
}

export async function getAlpacaOrderByClientId(
  clientOrderId: string
): Promise<AlpacaOrderSnapshot | null> {
  if (!hasAlpaca()) {
    return null;
  }

  try {
    const json = (await alpacaTradingRequest(
      `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`
    )) as Record<string, unknown>;
    return mapOrderSnapshot(json);
  } catch {
    return null;
  }
}

export async function cancelAlpacaOrder(orderId: string): Promise<AlpacaOrderSnapshot | null> {
  if (!hasAlpaca()) {
    return null;
  }

  const response = await fetch(`${appConfig.alpacaBaseUrl}/v2/orders/${encodeURIComponent(orderId)}`, {
    method: "DELETE",
    headers: alpacaHeaders()
  });

  if (!response.ok && response.status !== 204) {
    const raw = await response.text().catch(() => "");
    throw new Error(
      `Alpaca cancel failed: ${response.status} ${response.statusText}${raw ? ` - ${raw}` : ""}`
    );
  }

  return getAlpacaOrderById(orderId);
}

export async function replaceAlpacaOrder(
  orderId: string,
  payload: {
    qty?: number;
    limit_price?: number;
    stop_price?: number;
    time_in_force?: "day" | "gtc";
    client_order_id?: string;
  }
): Promise<AlpacaOrderSnapshot> {
  if (!hasAlpaca()) {
    throw new Error("Alpaca credentials are not configured.");
  }

  const response = await fetch(`${appConfig.alpacaBaseUrl}/v2/orders/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      ...alpacaHeaders()
    },
    body: JSON.stringify(payload)
  });

  const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !raw) {
    throw new Error(`Alpaca replace failed: ${response.status} ${response.statusText}`);
  }

  return mapOrderSnapshot(raw);
}

export async function listAlpacaOrders(limit = 50): Promise<BrokerOrderSummary[]> {
  if (!hasAlpaca()) {
    return [];
  }

  try {
    const json = (await alpacaTradingRequest(
      `/v2/orders?status=all&direction=desc&limit=${limit}`
    )) as Array<Record<string, unknown>>;
    return json.map(mapBrokerOrderSummary);
  } catch {
    return [];
  }
}

export async function listOpenAlpacaOrders(symbol?: string): Promise<BrokerOrderSummary[]> {
  if (!hasAlpaca()) {
    return [];
  }

  try {
    const json = (await alpacaTradingRequest(
      `/v2/orders?status=open&direction=desc&limit=50${symbol ? `&symbols=${encodeURIComponent(symbol)}` : ""}`
    )) as Array<Record<string, unknown>>;
    return json.map(mapBrokerOrderSummary);
  } catch {
    return [];
  }
}

export async function listAlpacaFillActivities(limit = 200): Promise<AlpacaTradeActivity[]> {
  if (!hasAlpaca()) {
    return [];
  }

  const collected: AlpacaTradeActivity[] = [];
  let pageToken: string | null = null;

  try {
    while (collected.length < limit) {
      const pageSize = Math.min(100, limit - collected.length);
      const params = new URLSearchParams({
        direction: "desc",
        page_size: String(pageSize)
      });
      if (pageToken) {
        params.set("page_token", pageToken);
      }

      const json = (await alpacaTradingRequest(
        `/v2/account/activities/FILL?${params.toString()}`
      )) as Array<Record<string, unknown>>;

      if (!Array.isArray(json) || json.length === 0) {
        break;
      }

      const page = json.map(mapTradeActivity);
      collected.push(...page);

      if (page.length < pageSize) {
        break;
      }

      pageToken = page.at(-1)?.id ?? null;
      if (!pageToken) {
        break;
      }
    }
  } catch {
    return [];
  }

  return collected
    .slice(0, limit)
    .sort((left, right) => right.transactionTime.localeCompare(left.transactionTime));
}

export async function collectEvidence(
  signal: SignalInput,
  symbolOverride?: string
): Promise<EvidencePack> {
  const activeSymbol = symbolOverride ?? signal.symbol;
  const effectiveMaxSpreadBps = Math.min(signal.maxSpreadBps, appConfig.maxShortSpreadBps);
  const effectiveMaxQuoteAgeMs = Math.min(signal.maxQuoteAgeMs, appConfig.maxShortQuoteAgeMs);
  const scoutUniverse = resolveUniverseSymbols({
    ...signal,
    symbol: activeSymbol
  }).slice(0, 8);

  const [marketSnapshot, account, asset, clock, position, recentOrders, scoutCandidates] =
    await Promise.all([
      getLatestMarketSnapshot(activeSymbol),
      getAlpacaAccountSnapshot(),
      getAlpacaAssetSnapshot(activeSymbol),
      getAlpacaClock(),
      getAlpacaPosition(activeSymbol),
      listOpenAlpacaOrders(activeSymbol),
      Promise.all(scoutUniverse.map((symbol) => buildScoutCandidate(symbol)))
    ]);

  const latestPrice =
    marketSnapshot.quote?.lastTradePrice ??
    marketSnapshot.quote?.askPrice ??
    marketSnapshot.quote?.bidPrice ??
    null;
  const marketDataPolicy = buildMarketDataPolicy(marketSnapshot.feedUsed, {
    subscribedToStream: marketStreamState.desiredSymbols.has(activeSymbol),
    quoteSourceMode: marketSnapshot.quote?.sourceMode ?? "snapshot"
  });

  const borrow = asset
    ? {
        shortable: asset.shortable,
        easyToBorrow: asset.easyToBorrow,
        eligibleToShort: Boolean(asset.shortable && asset.easyToBorrow && asset.tradable),
        maintenanceMarginRequirement: asset.maintenanceMarginRequirement,
        overnightBorrowRisk:
          asset.easyToBorrow === false
            ? ("high" as const)
            : (asset.maintenanceMarginRequirement ?? 0) >= 50
              ? ("moderate" as const)
              : ("low" as const)
      }
    : null;

  const freshEnough =
    marketSnapshot.quote?.quoteAgeMs == null
      ? signal.mode === "analysis"
      : marketSnapshot.quote.quoteAgeMs <= effectiveMaxQuoteAgeMs;
  const spreadWithinTolerance =
    marketSnapshot.quote?.spreadBps == null
      ? signal.mode === "analysis"
      : marketSnapshot.quote.spreadBps <= effectiveMaxSpreadBps;
  const entryReadiness =
    !freshEnough || !spreadWithinTolerance
      ? "blocked"
      : clock?.isOpen === false && signal.latencyProfile === "low_latency"
        ? "caution"
        : "ready";

  const latency = {
    profile: signal.latencyProfile,
    maxSpreadBps: effectiveMaxSpreadBps,
    maxQuoteAgeMs: effectiveMaxQuoteAgeMs,
    quoteAgeMs: marketSnapshot.quote?.quoteAgeMs ?? null,
    spreadBps: marketSnapshot.quote?.spreadBps ?? null,
    freshEnough,
    spreadWithinTolerance,
    entryReadiness
  } as const;

  const operationalNotes: string[] = [];

  if (!hasAlpaca()) {
    operationalNotes.push("Alpaca credentials are not configured; broker evidence is unavailable.");
  }
  if (marketSnapshot.note) {
    operationalNotes.push(marketSnapshot.note);
  }
  if (marketDataPolicy.liveStreaming) {
    operationalNotes.push(
      marketDataPolicy.subscribedToStream
        ? `Alpaca market data stream is active for ${activeSymbol} on ${marketDataPolicy.activeFeed.toUpperCase()} with ${marketDataPolicy.quoteSourceMode} quote usage.`
        : `Alpaca market data stream is running, but ${activeSymbol} is not currently subscribed.`
    );
  }
  if (account == null) {
    operationalNotes.push("No account snapshot was available from Alpaca.");
  } else {
    if (account.tradingBlocked) {
      operationalNotes.push("Alpaca reports that the account is currently trading_blocked.");
    }
    if (account.accountBlocked) {
      operationalNotes.push("Alpaca reports that the account is currently account_blocked.");
    }
    if (account.equity < appConfig.minShortEquityUsd) {
      operationalNotes.push(
        `Observed equity is below the configured short-selling floor of $${appConfig.minShortEquityUsd.toFixed(2)}.`
      );
    }
    if (account.patternDayTrader && account.daytradingBuyingPower != null) {
      operationalNotes.push(
        `Account is flagged as PDT with daytrading buying power of $${account.daytradingBuyingPower.toFixed(2)}.`
      );
    }
  }
  if (asset == null) {
    operationalNotes.push(`No Alpaca asset snapshot was available for ${activeSymbol}.`);
  } else {
    operationalNotes.push(
      `${activeSymbol} asset eligibility: tradable=${asset.tradable}, marginable=${String(asset.marginable)}, shortable=${String(asset.shortable)}, easy_to_borrow=${String(asset.easyToBorrow)}.`
    );
  }
  if (clock) {
    operationalNotes.push(
      clock.isOpen
        ? "Alpaca market clock reports the market is currently open."
        : `Alpaca market clock reports the market is closed until ${clock.nextOpen}.`
    );
  }
  if (position) {
    operationalNotes.push(
      `Existing ${position.side ?? "unknown"} position detected in ${activeSymbol}: qty=${position.qty}.`
    );
  }
  if (recentOrders.length > 0) {
    operationalNotes.push(
      `${recentOrders.length} open broker order(s) already exist for ${activeSymbol}.`
    );
  }
  if (!freshEnough) {
    operationalNotes.push("Latest quote is too stale for the configured short-entry latency profile.");
  }
  if (!spreadWithinTolerance) {
    operationalNotes.push("Observed spread exceeds the configured short-entry spread tolerance.");
  }

  return {
    latestPrice,
    accountBuyingPower: account?.buyingPower ?? null,
    marketSummary:
      latestPrice == null
        ? `No live Alpaca market quote was available for ${activeSymbol}; short entry timing is currently unverified.`
        : `${activeSymbol} ${marketSnapshot.quote?.sourceMode === "stream" ? "stream" : marketSnapshot.quote?.sourceMode === "hybrid" ? "hybrid stream/snapshot" : "snapshot"} quote shows last price near $${latestPrice.toFixed(2)} on ${marketSnapshot.feedUsed.toUpperCase()}, spread ${marketSnapshot.quote?.spreadBps?.toFixed(2) ?? "n/a"} bps, quote age ${marketSnapshot.quote?.quoteAgeMs ?? "n/a"} ms.`,
    operationalNotes,
    marketDataFeed: marketSnapshot.feedUsed,
    marketDataPolicy,
    account,
    asset,
    clock,
    position,
    recentOrders,
    quote: marketSnapshot.quote,
    borrow,
    latency,
    scoutCandidates: scoutCandidates.sort((left, right) => right.score - left.score)
  };
}
