import { TextDecoder } from "node:util";
import { appConfig, hasAlpaca, resolveAlpacaTradeStreamUrl } from "@mvp/config";
import { listLatestPositionSnapshots, listRuns } from "@mvp/db";
import {
  refreshAlpacaMarketDataSubscriptions,
  startAlpacaMarketDataStream
} from "@mvp/data";
import {
  applyTradeUpdateToMatchingRun,
  createAutoEntryRunsFromScan,
  processRun,
  reconcileRun,
  resumeApprovedRun
} from "@mvp/orchestration";
import { runShortScan } from "@mvp/screener";
import { captureBrokerObservabilitySnapshot, refreshAllRunTelemetry } from "@mvp/telemetry";

const POLL_INTERVAL_MS = appConfig.workerPollIntervalMs;
const decoder = new TextDecoder();
let lastSnapshotAt = 0;
let lastShortScanAt = 0;
let shortScanUnavailableLogged = false;

function decodeSocketPayload(data: unknown): string {
  if (typeof data === "string") {
    return data;
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return "";
  }
  if (data instanceof ArrayBuffer) {
    return decoder.decode(new Uint8Array(data));
  }
  if (ArrayBuffer.isView(data)) {
    return decoder.decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  return "";
}

async function handleTradeUpdateMessage(raw: unknown) {
  try {
    const payload = typeof raw === "string" ? JSON.parse(raw) : raw;
    const messages = Array.isArray(payload) ? payload : [payload];

    for (const message of messages) {
      const envelope = message as Record<string, unknown>;
      if (String(envelope.stream ?? "") === "authorization") {
        console.log("[worker] Alpaca trade stream authenticated.");
      }
      if (String(envelope.stream ?? "") === "listening") {
        console.log("[worker] Alpaca trade stream subscription confirmed.");
      }
      if (envelope.stream === "trade_updates") {
        await applyTradeUpdateToMatchingRun(message);
      }
    }
  } catch (error) {
    console.error("[worker] failed to process trade update", error);
  }
}

async function decodeTradeEventData(data: unknown) {
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return await data.text();
  }

  return decodeSocketPayload(data);
}

function startTradeStream() {
  if (!hasAlpaca()) {
    console.log("[worker] Alpaca trade stream disabled because credentials are not configured.");
    return;
  }

  const WebSocketImpl = (globalThis as { WebSocket?: new (url: string) => any }).WebSocket;
  if (!WebSocketImpl) {
    console.warn("[worker] WebSocket is not available in this runtime; trade update stream disabled.");
    return;
  }

  const url = resolveAlpacaTradeStreamUrl();
  const connect = () => {
    console.log(`[worker] connecting to Alpaca trade stream at ${url}`);
    const socket = new WebSocketImpl(url);

    socket.addEventListener("open", () => {
      console.log("[worker] Alpaca trade stream socket opened.");
      socket.send(
        JSON.stringify({
          action: "auth",
          key: appConfig.alpacaApiKey,
          secret: appConfig.alpacaSecretKey
        })
      );
      socket.send(
        JSON.stringify({
          action: "listen",
          data: {
            streams: ["trade_updates"]
          }
        })
      );
    });

    socket.addEventListener("message", (event: { data: unknown }) => {
      void (async () => {
        const raw = await decodeTradeEventData(event.data);
        if (!raw) {
          return;
        }
        await handleTradeUpdateMessage(raw);
      })().catch((error) => {
        console.error("[worker] failed to decode trade stream payload", error);
      });
    });

    socket.addEventListener("error", (error: unknown) => {
      console.error("[worker] Alpaca trade stream error", error);
    });

    socket.addEventListener("close", () => {
      console.warn("[worker] Alpaca trade stream closed; reconnecting soon.");
      setTimeout(connect, appConfig.alpacaReconcileIntervalMs);
    });
  };

  connect();
}

async function maybeCaptureObservability() {
  const now = Date.now();
  if (now - lastSnapshotAt < appConfig.alpacaReconcileIntervalMs) {
    return;
  }

  lastSnapshotAt = now;
  try {
    const result = await captureBrokerObservabilitySnapshot();
    if (result) {
      console.log(
        `[worker] captured portfolio snapshot with ${result.positionSnapshots.length} position(s).`
      );
    }
  } catch (error) {
    console.error("[worker] failed to capture observability snapshot", error);
  }
}

async function maybeRunScheduledShortScan() {
  if (!appConfig.shortScanEnabled) {
    return;
  }

  if (!hasAlpaca()) {
    if (!shortScanUnavailableLogged) {
      console.log("[worker] short screener disabled because Alpaca credentials are not configured.");
      shortScanUnavailableLogged = true;
    }
    return;
  }

  shortScanUnavailableLogged = false;
  const now = Date.now();
  if (now - lastShortScanAt < appConfig.shortScanIntervalMs) {
    return;
  }

  lastShortScanAt = now;
  try {
    const scan = await runShortScan("scheduled");
    console.log(
      `[worker] completed scheduled short scan ${scan.id} with ${scan.topCandidates.length} ranked candidate(s).`
    );

    const autoEntryRuns = await createAutoEntryRunsFromScan(scan);
    if (autoEntryRuns.length > 0) {
      console.log(
        `[worker] auto-entry created ${autoEntryRuns.length} run(s): ${autoEntryRuns
          .map((run) => `${run.id}:${run.signal.symbol}:${run.signal.mode}`)
          .join(", ")}`
      );

      for (const run of autoEntryRuns) {
        try {
          await processRun(run.id);
          console.log(`[worker] processed auto-entry run ${run.id}`);
        } catch (error) {
          console.error(`[worker] failed auto-entry run ${run.id}`, error);
        }
      }
    }
  } catch (error) {
    console.error("[worker] scheduled short scan failed", error);
  }
}

async function tick() {
  const runs = await listRuns();
  const positionSnapshots = await listLatestPositionSnapshots();
  const queue = runs.filter((run) =>
    ["queued", "approved", "executing"].includes(run.status)
  );
  const activeSymbols = [
    ...queue.map((run) => run.tradeIntent?.selectedSymbol ?? run.signal.symbol),
    ...positionSnapshots.map((snapshot) => snapshot.symbol)
  ];
  refreshAlpacaMarketDataSubscriptions(activeSymbols);

  for (const run of queue) {
    console.log(
      `[worker] processing run ${run.id} (${run.tradeIntent?.selectedSymbol ?? run.signal.symbol}) with status ${run.status}`
    );
    try {
      if (run.status === "queued") {
        await processRun(run.id);
      } else if (run.status === "approved") {
        await resumeApprovedRun(run.id);
      } else {
        await reconcileRun(run.id);
      }
      console.log(`[worker] finished run ${run.id}`);
    } catch (error) {
      console.error(`[worker] failed run ${run.id}`, error);
    }
  }

  await maybeRunScheduledShortScan();
  await maybeCaptureObservability();

  try {
    await refreshAllRunTelemetry();
  } catch (error) {
    console.error("[worker] failed to refresh telemetry metrics", error);
  }
}

console.log("[worker] started polling the trading run store.");
startTradeStream();
startAlpacaMarketDataStream();
await tick();
setInterval(() => {
  void tick();
}, POLL_INTERVAL_MS);
