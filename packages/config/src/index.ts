import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  AutoEntryPolicyRecordSchema,
  AutoEntryPolicySchema,
  autoEntryModes,
  executionModes,
  executionProviders,
  latencyProfiles,
  setupPreferences
} from "@mvp/domain";

function readFlag(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value === "") {
    return fallback;
  }
  return value.toLowerCase() === "true";
}

function resolveExecutionMode() {
  const requested = process.env.EXECUTION_MODE ?? "paper";
  if (executionModes.includes(requested as (typeof executionModes)[number])) {
    return requested as (typeof executionModes)[number];
  }
  return "paper";
}

function resolveExecutionProvider() {
  const requested = process.env.EXECUTION_PROVIDER ?? "alpaca";
  if (executionProviders.includes(requested as (typeof executionProviders)[number])) {
    return requested as (typeof executionProviders)[number];
  }
  return "alpaca";
}

function resolveAutoEntryMode() {
  const requested = process.env.AUTO_ENTRY_MODE ?? "disabled";
  if (autoEntryModes.includes(requested as (typeof autoEntryModes)[number])) {
    return requested as (typeof autoEntryModes)[number];
  }
  return "disabled";
}

function resolveLatencyProfile(
  value: string | undefined,
  fallback: (typeof latencyProfiles)[number]
) {
  if (value && latencyProfiles.includes(value as (typeof latencyProfiles)[number])) {
    return value as (typeof latencyProfiles)[number];
  }
  return fallback;
}

function resolveSetupPreference(
  value: string | undefined,
  fallback: (typeof setupPreferences)[number]
) {
  if (value && setupPreferences.includes(value as (typeof setupPreferences)[number])) {
    return value as (typeof setupPreferences)[number];
  }
  return fallback;
}

function resolveAiProvider() {
  const requested = (process.env.AI_PROVIDER ?? "").trim().toLowerCase();
  if (requested === "openai" || requested === "gateway") {
    return requested;
  }

  if ((process.env.OPENAI_API_KEY ?? "").length > 0) {
    return "openai";
  }

  return "gateway";
}

export const appConfig = {
  aiProvider: resolveAiProvider(),
  aiGatewayApiKey: process.env.AI_GATEWAY_API_KEY ?? "",
  aiGatewayBaseUrl: process.env.AI_GATEWAY_BASE_URL ?? "https://ai-gateway.vercel.sh/v3/ai",
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  openaiBaseUrl: process.env.OPENAI_BASE_URL ?? "",
  aiModel: process.env.AI_MODEL ?? "",
  aiScoutModel: process.env.AI_SCOUT_MODEL ?? "",
  aiThesisModel: process.env.AI_THESIS_MODEL ?? "",
  aiAdversaryModel: process.env.AI_ADVERSARY_MODEL ?? "",
  aiDecisionModel: process.env.AI_DECISION_MODEL ?? "",
  aiMaxRetries: Number(process.env.AI_MAX_RETRIES ?? "2"),
  aiTelemetryEnabled: readFlag(process.env.AI_TELEMETRY_ENABLED, true),
  alpacaApiKey: process.env.APCA_API_KEY_ID ?? "",
  alpacaSecretKey: process.env.APCA_API_SECRET_KEY ?? "",
  alpacaBaseUrl: process.env.ALPACA_BASE_URL ?? "https://paper-api.alpaca.markets",
  alpacaMarketDataFeed:
    process.env.ALPACA_MARKET_DATA_FEED === "sip" ? "sip" : "iex",
  alpacaMarketDataFallbackEnabled: readFlag(
    process.env.ALPACA_MARKET_DATA_FALLBACK_ENABLED,
    true
  ),
  alpacaMarketStreamUrl: process.env.ALPACA_MARKET_STREAM_URL ?? "",
  alpacaTradeStreamUrl: process.env.ALPACA_TRADE_STREAM_URL ?? "",
  alpacaReconcileIntervalMs: Number(process.env.ALPACA_RECONCILE_INTERVAL_MS ?? "8000"),
  workerPollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS ?? "2000"),
  shortScanEnabled: readFlag(process.env.SHORT_SCAN_ENABLED, true),
  shortScanIntervalMs: Number(process.env.SHORT_SCAN_INTERVAL_MS ?? "300000"),
  shortScanMaxSymbols: Number(process.env.SHORT_SCAN_MAX_SYMBOLS ?? "300"),
  shortScanTopCandidates: Number(process.env.SHORT_SCAN_TOP_CANDIDATES ?? "20"),
  shortScanMinPriceUsd: Number(process.env.SHORT_SCAN_MIN_PRICE_USD ?? "5"),
  shortScanMaxPriceUsd: Number(process.env.SHORT_SCAN_MAX_PRICE_USD ?? "250"),
  databaseUrl: process.env.DATABASE_URL ?? "",
  runtimeDir: path.resolve(process.cwd(), process.env.MVP_RUNTIME_DIR ?? ".runtime"),
  executionMode: resolveExecutionMode(),
  executionProvider: resolveExecutionProvider(),
  autoEntryMode: resolveAutoEntryMode(),
  autoEntryNotionalUsd: Number(process.env.AUTO_ENTRY_NOTIONAL_USD ?? "150"),
  autoEntryMinScore: Number(process.env.AUTO_ENTRY_MIN_SCORE ?? "3.5"),
  autoEntryMaxCandidatesPerScan: Number(process.env.AUTO_ENTRY_MAX_CANDIDATES_PER_SCAN ?? "1"),
  autoEntryCooldownMinutes: Number(process.env.AUTO_ENTRY_COOLDOWN_MINUTES ?? "180"),
  autoEntryRequireMarketOpen: readFlag(process.env.AUTO_ENTRY_REQUIRE_MARKET_OPEN, true),
  autoEntryRequireReadyCandidates: readFlag(process.env.AUTO_ENTRY_REQUIRE_READY_CANDIDATES, true),
  autoEntryHorizon:
    process.env.AUTO_ENTRY_HORIZON === "intraday" ||
    process.env.AUTO_ENTRY_HORIZON === "position"
      ? process.env.AUTO_ENTRY_HORIZON
      : "swing",
  autoEntryLatencyProfile: resolveLatencyProfile(
    process.env.AUTO_ENTRY_LATENCY_PROFILE,
    "low_latency"
  ),
  autoEntrySetupPreference: resolveSetupPreference(
    process.env.AUTO_ENTRY_SETUP_PREFERENCE,
    "auto"
  ),
  autoEntryMaxSpreadBps: Number(
    process.env.AUTO_ENTRY_MAX_SPREAD_BPS ?? process.env.MAX_SHORT_SPREAD_BPS ?? "60"
  ),
  autoEntryUniverseSize: Number(process.env.AUTO_ENTRY_UNIVERSE_SIZE ?? "1"),
  maxOrderNotionalUsd: Number(process.env.MAX_ORDER_NOTIONAL ?? "500"),
  maxPositionNotionalUsd: Number(process.env.MAX_POSITION_NOTIONAL ?? "1000"),
  minShortEquityUsd: Number(process.env.MIN_SHORT_EQUITY_USD ?? "2000"),
  maxShortSpreadBps: Number(process.env.MAX_SHORT_SPREAD_BPS ?? "60"),
  maxShortQuoteAgeMs: Number(process.env.MAX_SHORT_QUOTE_AGE_MS ?? "15000"),
  shortMarketBufferPct: Number(process.env.SHORT_MARKET_BUFFER_PCT ?? "0.03"),
  requireApprovalForLive: readFlag(process.env.REQUIRE_APPROVAL_FOR_LIVE, true),
  operatorEmail: process.env.OPERATOR_EMAIL ?? "operator@local",
  operatorPassword: process.env.OPERATOR_PASSWORD ?? "",
  sessionSecret: process.env.SESSION_SECRET ?? ""
};

const autoEntryPolicyFile = path.join(appConfig.runtimeDir, "auto-entry-policy.json");

export function hasLanguageModel(): boolean {
  const hasConfiguredModel = [
    appConfig.aiModel,
    appConfig.aiScoutModel,
    appConfig.aiThesisModel,
    appConfig.aiAdversaryModel,
    appConfig.aiDecisionModel
  ].some((value) => value.length > 0);

  if (!hasConfiguredModel) {
    return false;
  }

  if (appConfig.aiProvider === "openai") {
    return appConfig.openaiApiKey.length > 0;
  }

  return appConfig.aiGatewayApiKey.length > 0;
}

export function hasAlpaca(): boolean {
  return appConfig.alpacaApiKey.length > 0 && appConfig.alpacaSecretKey.length > 0;
}

export function resolveAiModelForPhase(
  phase: "scout" | "thesis" | "adversary" | "decision"
): string {
  if (phase === "scout" && appConfig.aiScoutModel) {
    return appConfig.aiScoutModel;
  }
  if (phase === "thesis" && appConfig.aiThesisModel) {
    return appConfig.aiThesisModel;
  }
  if (phase === "adversary" && appConfig.aiAdversaryModel) {
    return appConfig.aiAdversaryModel;
  }
  if (phase === "decision" && appConfig.aiDecisionModel) {
    return appConfig.aiDecisionModel;
  }
  return appConfig.aiModel;
}

export function resolveAlpacaTradeStreamUrl(): string {
  if (appConfig.alpacaTradeStreamUrl) {
    return appConfig.alpacaTradeStreamUrl;
  }

  if (appConfig.alpacaBaseUrl.includes("paper-api")) {
    return "wss://paper-api.alpaca.markets/stream";
  }

  return "wss://api.alpaca.markets/stream";
}

export function resolveAlpacaMarketDataStreamUrl(feed = appConfig.alpacaMarketDataFeed): string {
  if (appConfig.alpacaMarketStreamUrl) {
    return appConfig.alpacaMarketStreamUrl;
  }

  return `wss://stream.data.alpaca.markets/v2/${feed}`;
}

export function hasDatabase(): boolean {
  return appConfig.databaseUrl.length > 0;
}

export function hasOperatorAuth(): boolean {
  return appConfig.operatorPassword.length > 0 && appConfig.sessionSecret.length > 0;
}

export function isAutoEntryEnabled() {
  return appConfig.autoEntryMode !== "disabled";
}

export function resolveAutoEntryExecutionMode(mode = appConfig.autoEntryMode) {
  if (mode === "paper") {
    return "paper" as const;
  }
  if (mode === "live_approval" || mode === "live_auto") {
    return "live" as const;
  }
  return null;
}

export function allowsPolicyAutoApproval(mode = appConfig.autoEntryMode) {
  return mode === "live_auto";
}

export function getConfiguredAutoEntryPolicy() {
  return AutoEntryPolicySchema.parse({
    mode: appConfig.autoEntryMode,
    notionalUsd: appConfig.autoEntryNotionalUsd,
    minScore: appConfig.autoEntryMinScore,
    maxCandidatesPerScan: appConfig.autoEntryMaxCandidatesPerScan,
    cooldownMinutes: appConfig.autoEntryCooldownMinutes,
    requireMarketOpen: appConfig.autoEntryRequireMarketOpen,
    requireReadyCandidates: appConfig.autoEntryRequireReadyCandidates,
    horizon: appConfig.autoEntryHorizon,
    latencyProfile: appConfig.autoEntryLatencyProfile,
    setupPreference: appConfig.autoEntrySetupPreference,
    maxSpreadBps: appConfig.autoEntryMaxSpreadBps,
    universeSize: appConfig.autoEntryUniverseSize
  });
}

async function ensureRuntimeDir() {
  await mkdir(appConfig.runtimeDir, { recursive: true });
}

export async function getAutoEntryPolicyRecord() {
  const fallback = AutoEntryPolicyRecordSchema.parse({
    source: "env",
    updatedAt: null,
    updatedBy: null,
    policy: getConfiguredAutoEntryPolicy()
  });

  try {
    await ensureRuntimeDir();
    const raw = await readFile(autoEntryPolicyFile, "utf8");
    return AutoEntryPolicyRecordSchema.parse(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

export async function getAutoEntryPolicy() {
  const record = await getAutoEntryPolicyRecord();
  return record.policy;
}

export async function updateAutoEntryPolicy(
  policy: unknown,
  actorLabel?: string | null
) {
  const nextRecord = AutoEntryPolicyRecordSchema.parse({
    source: "runtime_override",
    updatedAt: new Date().toISOString(),
    updatedBy: actorLabel ?? null,
    policy: AutoEntryPolicySchema.parse(policy)
  });

  await ensureRuntimeDir();
  await writeFile(autoEntryPolicyFile, JSON.stringify(nextRecord, null, 2), "utf8");
  return nextRecord;
}

export async function resetAutoEntryPolicy() {
  const nextRecord = AutoEntryPolicyRecordSchema.parse({
    source: "env",
    updatedAt: null,
    updatedBy: null,
    policy: getConfiguredAutoEntryPolicy()
  });

  await ensureRuntimeDir();
  await writeFile(autoEntryPolicyFile, JSON.stringify(nextRecord, null, 2), "utf8");
  return nextRecord;
}
