import { Output, createGateway, generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { z } from "zod";
import {
  appConfig,
  hasLanguageModel,
  resolveAiModelForPhase
} from "@mvp/config";
import {
  type DebateCase,
  DebateCaseSchema,
  type EvidencePack,
  type OrderPlan,
  OrderPlanSchema,
  type ShortScoutCandidate,
  type ShortSetupType,
  shortSetupTypes,
  type SignalInput,
  SignalInputSchema,
  type TradeIntent,
  TradeIntentSchema
} from "@mvp/domain";

type AgentPhase = "scout" | "thesis" | "adversary" | "decision";

const gatewayProvider = createGateway({
  apiKey: appConfig.aiGatewayApiKey,
  baseURL: appConfig.aiGatewayBaseUrl
});

const openaiProvider = createOpenAI({
  apiKey: appConfig.openaiApiKey || undefined,
  baseURL: appConfig.openaiBaseUrl || undefined
});

function resolveProviderModelId(modelId: string) {
  if (appConfig.aiProvider === "openai") {
    if (modelId.startsWith("openai/")) {
      return modelId.slice("openai/".length);
    }
    if (modelId.startsWith("openai:")) {
      return modelId.slice("openai:".length);
    }
  }

  return modelId;
}

function getModel(phase: AgentPhase) {
  const modelId = resolveProviderModelId(resolveAiModelForPhase(phase));
  if (appConfig.aiProvider === "openai") {
    return openaiProvider(modelId);
  }

  return gatewayProvider(modelId);
}

function isOpenAiReasoningModel(modelId: string) {
  const normalized = modelId.toLowerCase();
  return (
    normalized.startsWith("gpt-5") ||
    normalized.startsWith("o1") ||
    normalized.startsWith("o3") ||
    normalized.startsWith("o4")
  );
}

function shouldSendTemperature(phase: AgentPhase) {
  if (appConfig.aiProvider !== "openai") {
    return true;
  }

  const modelId = resolveProviderModelId(resolveAiModelForPhase(phase));
  return !isOpenAiReasoningModel(modelId);
}

function baseConfidenceForMode(mode: SignalInput["mode"]): number {
  if (mode === "analysis") {
    return 0.56;
  }
  if (mode === "live") {
    return 0.46;
  }
  return 0.61;
}

function shouldCover(signal: SignalInput, evidence: EvidencePack) {
  return signal.workflow === "cover_short" && evidence.position?.side === "short";
}

function createTelemetryOptions(
  phase: AgentPhase,
  symbol: string,
  operation: string
) {
  if (!appConfig.aiTelemetryEnabled) {
    return undefined;
  }

  return {
    isEnabled: true,
    functionId: `shortTrading.${phase}.${operation}`,
    metadata: {
      phase,
      symbol
    },
    recordInputs: false
  } as const;
}

function normalizeTradeIntentForWorkflow(
  signal: SignalInput,
  evidence: EvidencePack,
  intent: TradeIntent
): TradeIntent {
  const workflow = signal.workflow;
  const hasCoverableShort = shouldCover(signal, evidence);
  const normalizedAction =
    workflow === "cover_short"
      ? hasCoverableShort && intent.action !== "sell_to_open"
        ? "buy_to_cover"
        : "no_trade"
      : intent.action === "buy_to_cover"
        ? "no_trade"
        : intent.action;

  return {
    ...intent,
    workflow,
    focus: "short",
    action: normalizedAction
  };
}

function normalizeOrderPlanForWorkflow(
  intent: TradeIntent,
  plan: OrderPlan
): OrderPlan {
  if (intent.workflow === "cover_short") {
    return {
      ...plan,
      side: "buy",
      action: plan.action === "sell_to_open" ? "no_trade" : plan.action
    };
  }

  return {
    ...plan,
    side: "sell",
    action: plan.action === "buy_to_cover" ? "no_trade" : plan.action
  };
}

function extractGeneratedValue(error: unknown): unknown {
  if (!error || typeof error !== "object") {
    return null;
  }

  const directValue = (error as { cause?: { value?: unknown }; value?: unknown }).cause?.value;
  if (directValue != null) {
    return directValue;
  }

  const fallbackValue = (error as { value?: unknown }).value;
  if (fallbackValue != null) {
    return fallbackValue;
  }

  const text = (error as { text?: unknown }).text;
  if (typeof text === "string" && text.length > 0) {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  return null;
}

function normalizeTradeIntentCandidate(raw: unknown, fallback: TradeIntent): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return raw;
  }

  const next = { ...(raw as Record<string, unknown>) };
  if (
    typeof next.setupType !== "string" ||
    !shortSetupTypes.includes(next.setupType as ShortSetupType)
  ) {
    next.setupType = fallback.setupType;
  }

  if (typeof next.catalyst !== "string" || next.catalyst.trim().length === 0) {
    next.catalyst = fallback.catalyst;
  }

  return next;
}

async function maybeGenerate<T>({
  phase,
  schema,
  name,
  description,
  prompt,
  fallback,
  symbol,
  repairGeneratedValue
}: {
  phase: AgentPhase;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  name: string;
  description: string;
  prompt: string;
  fallback: T;
  symbol: string;
  repairGeneratedValue?: (raw: unknown) => unknown;
}): Promise<T> {
  if (!hasLanguageModel()) {
    return fallback;
  }

  const modelId = resolveAiModelForPhase(phase);
  if (!modelId) {
    return fallback;
  }

  try {
    const result = await generateText({
      model: getModel(phase),
      prompt,
      ...(shouldSendTemperature(phase) ? { temperature: 0 } : {}),
      experimental_output: Output.object({
        schema
      }),
      maxRetries: appConfig.aiMaxRetries,
      experimental_telemetry: createTelemetryOptions(phase, symbol, name)
    });

    return schema.parse(result.experimental_output);
  } catch (error) {
    if (repairGeneratedValue) {
      const recoveredValue = extractGeneratedValue(error);
      if (recoveredValue != null) {
        try {
          return schema.parse(repairGeneratedValue(recoveredValue));
        } catch {
          // Fall through to the standard fallback path.
        }
      }
    }

    console.warn(
      `[agents] ${phase} generation failed for ${symbol}; falling back to deterministic output.`,
      error
    );
    return fallback;
  }
}

function pickSetupPreference(signal: SignalInput, evidence: EvidencePack): ShortSetupType {
  if (signal.setupPreference !== "auto") {
    return signal.setupPreference;
  }

  if (signal.workflow === "cover_short") {
    return "failed_rally";
  }

  const move = evidence.quote?.changeFromPrevClosePct ?? null;
  if (move != null && move <= -6) {
    return "catalyst_breakdown";
  }
  if (move != null && move >= 8) {
    return "failed_rally";
  }
  if ((evidence.borrow?.maintenanceMarginRequirement ?? 0) >= 50) {
    return "liquidity_crack";
  }
  return "overextended_breakdown";
}

function candidateScore(candidate: ShortScoutCandidate) {
  let score = 0;
  if (candidate.easyToBorrow) score += 1.25;
  if (candidate.shortable) score += 1.1;
  if (candidate.spreadBps != null) {
    score += candidate.spreadBps <= 25 ? 1.4 : candidate.spreadBps <= 60 ? 0.6 : -1.1;
  }
  if (candidate.quoteAgeMs != null) {
    score += candidate.quoteAgeMs <= 4000 ? 1 : candidate.quoteAgeMs <= 15000 ? 0.4 : -1;
  }
  if (candidate.changeFromPrevClosePct != null) {
    score += candidate.changeFromPrevClosePct <= -3 ? 1.4 : candidate.changeFromPrevClosePct >= 7 ? 1 : 0;
  }
  if (candidate.intradayRangePositionPct != null) {
    score += candidate.intradayRangePositionPct <= 0.3 ? 0.8 : candidate.intradayRangePositionPct >= 0.8 ? 0.4 : 0;
  }
  if (candidate.lastPrice != null && candidate.lastPrice < 5) {
    score -= 0.75;
  }
  return Number(score.toFixed(3));
}

function normalizeCandidates(signal: SignalInput, evidence: EvidencePack): ShortScoutCandidate[] {
  const seedCandidates =
    evidence.scoutCandidates.length > 0
      ? evidence.scoutCandidates
      : [
          {
            symbol: signal.symbol,
            lastPrice: evidence.latestPrice,
            bidPrice: evidence.quote?.bidPrice ?? null,
            askPrice: evidence.quote?.askPrice ?? null,
            spreadBps: evidence.quote?.spreadBps ?? null,
            quoteAgeMs: evidence.quote?.quoteAgeMs ?? null,
            changeFromPrevClosePct: evidence.quote?.changeFromPrevClosePct ?? null,
            intradayRangePositionPct: evidence.quote?.intradayRangePositionPct ?? null,
            shortable: evidence.asset?.shortable ?? null,
            easyToBorrow: evidence.asset?.easyToBorrow ?? null,
            score: 0,
            notes: evidence.operationalNotes.slice(0, 3)
          }
        ];

  return seedCandidates
    .map((candidate) => ({
      ...candidate,
      score: candidate.score === 0 ? candidateScore(candidate) : candidate.score
    }))
    .sort((left, right) => right.score - left.score);
}

export async function extractTradeIntent(
  signal: SignalInput,
  evidence: EvidencePack
): Promise<TradeIntent> {
  const sanitized = SignalInputSchema.parse(signal);
  const ranking = normalizeCandidates(sanitized, evidence);
  const selected = ranking[0]?.symbol ?? sanitized.symbol;
  const setupType = pickSetupPreference(sanitized, evidence);
  const confidence = baseConfidenceForMode(sanitized.mode);
  const coverRequested = shouldCover(sanitized, evidence);
  const fallbackIntent = TradeIntentSchema.parse({
    symbol: sanitized.symbol,
    selectedSymbol: selected,
    candidateSymbols: ranking.map((candidate) => candidate.symbol),
    workflow: sanitized.workflow,
    focus: "short",
    action: coverRequested
      ? "buy_to_cover"
      : evidence.borrow?.eligibleToShort && evidence.latency?.entryReadiness !== "blocked"
        ? "sell_to_open"
        : "no_trade",
    setupType,
    thesis: sanitized.thesis,
    catalyst: coverRequested
      ? "Existing short exposure is being reviewed for an orderly cover based on live risk and thesis conditions."
      : evidence.quote?.changeFromPrevClosePct != null
        ? `Price is ${evidence.quote.changeFromPrevClosePct.toFixed(2)}% versus the previous close, supporting a short-focused review.`
        : "Borrow and price-action context need to align before a short can be opened.",
    confidence,
    horizon: sanitized.horizon,
    requestedNotionalUsd: sanitized.notionalUsd,
    latencyProfile: sanitized.latencyProfile,
    entryWindow: coverRequested
      ? "Cover only against fresh, executable quotes while preserving short-risk discipline."
      : sanitized.latencyProfile === "low_latency"
        ? "Enter only when the quote is fresh and the spread remains tight enough to short immediately."
        : "Prefer patient entry after confirming continued downside and stable borrow eligibility.",
    invalidation: coverRequested
      ? `Do not delay the cover if ${selected} begins to squeeze, spread quality collapses, or risk controls require exit.`
      : evidence.quote?.dayHigh != null
        ? `Cover if ${selected} reclaims intraday highs or the borrow/latency gates deteriorate.`
        : `Cover if ${selected} invalidates the short thesis or borrow status changes.`,
    coverPlan: coverRequested
      ? [
          "Cover immediately if the short is no longer justified or the market starts squeezing aggressively.",
          "Prioritize clean execution over trying to optimize the last few cents of downside."
        ]
      : [
          "Cover immediately on borrow ineligibility or a major adverse squeeze signal.",
          "Reduce or cover if spread widens materially beyond the configured execution threshold.",
          "Take profits into accelerated downside if the catalyst begins to exhaust."
        ],
    candidateRanking: ranking
  });

  const intent: TradeIntent = await maybeGenerate<TradeIntent>({
    phase: "scout",
    schema: TradeIntentSchema,
    name: "trade_intent",
    description: "A structured short-entry or short-cover intent.",
    symbol: selected,
    prompt: [
      "You are the short-opportunity scout for an agentic trading system.",
      "Choose the most executable short candidate from the ranked universe.",
      "If the workflow is cover_short, focus on whether the system should buy to cover an existing short position instead of opening a new short.",
      "Prefer no_trade when borrow eligibility, quote timing, or position state does not support an executable action.",
      `Allowed setup types: ${shortSetupTypes.join(", ")}.`,
      JSON.stringify(
        {
          signal: sanitized,
          evidence,
          candidateRanking: ranking
        },
        null,
        2
      )
    ].join("\n\n"),
    fallback: fallbackIntent,
    repairGeneratedValue: (raw) => normalizeTradeIntentCandidate(raw, fallbackIntent)
  });

  return normalizeTradeIntentForWorkflow(sanitized, evidence, intent);
}

export async function buildShortCase(
  intent: TradeIntent,
  evidence: EvidencePack
): Promise<DebateCase> {
  const coverRequested = intent.action === "buy_to_cover";

  return maybeGenerate<DebateCase>({
    phase: "thesis",
    schema: DebateCaseSchema,
    name: "short_case",
    description: "A concise case supporting either a short entry or a short cover.",
    symbol: intent.selectedSymbol,
    prompt: [
      coverRequested
        ? "You are the short-position manager for a low-latency short-selling system."
        : "You are the short-thesis agent for a low-latency short-selling system.",
      coverRequested
        ? "Produce a concise memo supporting a buy-to-cover decision with execution-aware exit logic."
        : "Produce a concise supportive short memo with executable downside reasons and timing-aware entry logic.",
      JSON.stringify({ intent, evidence }, null, 2)
    ].join("\n\n"),
    fallback: {
      summary: coverRequested
        ? `Cover thesis for ${intent.selectedSymbol}: the short should be reduced or exited if squeeze risk is rising or the original setup is exhausted.`
        : `Short thesis for ${intent.selectedSymbol}: ${intent.setupType.replaceAll("_", " ")} conditions support a tactical short if borrow and spread conditions remain acceptable.`,
      keyPoints: coverRequested
        ? [
            `${intent.selectedSymbol} already has short exposure that should be managed with fresh quotes and clear exit discipline.`,
            "Buy-to-cover decisions should prioritize avoiding squeeze risk and preserving realized gains."
          ]
        : [
            `${intent.selectedSymbol} remains aligned with a ${intent.setupType.replaceAll("_", " ")} setup.`,
            "Execution should happen only while quote freshness and spread quality remain within the configured short-selling tolerance."
          ],
      confidence: intent.confidence,
      urgency: intent.latencyProfile
    }
  });
}

export async function buildSqueezeRiskCase(
  intent: TradeIntent,
  evidence: EvidencePack
): Promise<DebateCase> {
  const coverRequested = intent.action === "buy_to_cover";

  return maybeGenerate<DebateCase>({
    phase: "adversary",
    schema: DebateCaseSchema,
    name: "squeeze_risk_case",
    description: "A concise adversarial case that pressure-tests the short workflow.",
    symbol: intent.selectedSymbol,
    prompt: [
      "You are the squeeze-risk adversary for a short-selling system.",
      coverRequested
        ? "Challenge the cover decision by identifying reasons the exit may be premature, but treat squeeze risk and risk controls as higher priority than maximizing downside."
        : "Try to reject the trade by identifying borrow instability, spread fragility, bad entry timing, and upside squeeze risk.",
      JSON.stringify({ intent, evidence }, null, 2)
    ].join("\n\n"),
    fallback: {
      summary: coverRequested
        ? `Adversary view for ${intent.selectedSymbol}: avoid impulsive covering unless risk controls or squeeze conditions justify it.`
        : `Adversary view for ${intent.selectedSymbol}: the short can fail if borrow state weakens or entry quality degrades.`,
      keyPoints: coverRequested
        ? [
            "Covering too early can destroy expectancy if the downside setup is still intact.",
            "Even during a cover, quote freshness and spread quality matter because poor exits can give back a large share of gains."
          ]
        : [
            "Shorts fail quickly when the quote goes stale, spreads widen, or the name squeezes on fresh news.",
            "Borrow eligibility and execution quality are as important as the directional thesis for a short-focused system."
          ],
      confidence: Math.max(0.35, 1 - intent.confidence / 2),
      urgency: intent.latencyProfile
    }
  });
}

function fallbackOrderPlan(intent: TradeIntent, evidence: EvidencePack): OrderPlan {
  const spreadBlocked =
    evidence.latency?.spreadWithinTolerance === false ||
    (evidence.quote?.spreadBps != null &&
      evidence.quote.spreadBps >
        (intent.candidateRanking[0]?.spreadBps ?? Number.MAX_SAFE_INTEGER) &&
      intent.latencyProfile === "low_latency");

  const quoteBlocked = evidence.latency?.freshEnough === false || spreadBlocked;
  const coverRequested = intent.action === "buy_to_cover";

  if (coverRequested) {
    const hasShortPosition = evidence.position?.side === "short" && Math.abs(evidence.position.qty) > 0;
    const blocked = !hasShortPosition || quoteBlocked;

    return {
      symbol: intent.selectedSymbol,
      side: "buy",
      action: blocked ? "no_trade" : "buy_to_cover",
      notionalUsd: blocked ? 0 : Math.max(1, Math.round(intent.requestedNotionalUsd)),
      orderType: "market",
      timeInForce: "day",
      limitPrice: null,
      extendedHours: false,
      rationale: blocked
        ? "The cover request could not be executed because there is no active short position or current quote quality is insufficient."
        : `Buy to cover ${intent.selectedSymbol} using fresh ask-side pricing and strict short-risk exit discipline.`,
      confidence: intent.confidence,
      setupType: intent.setupType,
      latencyProfile: intent.latencyProfile,
      maxSpreadBps: evidence.latency?.maxSpreadBps ?? null,
      maxQuoteAgeMs: evidence.latency?.maxQuoteAgeMs ?? null,
      entryReference:
        evidence.quote?.askPrice != null
          ? `Use ask-side cover discipline near $${evidence.quote.askPrice.toFixed(2)}.`
          : "Refresh the latest executable quote immediately before covering.",
      invalidation: intent.invalidation,
      coverPlan: intent.coverPlan
    };
  }

  const blocked =
    intent.action === "no_trade" ||
    !evidence.borrow?.eligibleToShort ||
    quoteBlocked;

  if (blocked) {
    return {
      symbol: intent.selectedSymbol,
      side: "sell",
      action: "no_trade",
      notionalUsd: 0,
      orderType: "market",
      timeInForce: "day",
      limitPrice: null,
      extendedHours: false,
      rationale:
        "The short thesis may exist, but current borrow eligibility or execution timing does not support an entry right now.",
      confidence: intent.confidence,
      setupType: intent.setupType,
      latencyProfile: intent.latencyProfile,
      maxSpreadBps: null,
      maxQuoteAgeMs: null,
      entryReference: null,
      invalidation: intent.invalidation,
      coverPlan: intent.coverPlan
    };
  }

  const referenceBid = evidence.quote?.bidPrice ?? evidence.latestPrice ?? null;
  const orderType =
    intent.latencyProfile === "low_latency" && (evidence.quote?.spreadBps ?? 0) <= 25
      ? "market"
      : "limit";

  return {
    symbol: intent.selectedSymbol,
    side: "sell",
    action: "sell_to_open",
    notionalUsd: Math.max(1, Math.round(intent.requestedNotionalUsd)),
    orderType,
    timeInForce: "day",
    limitPrice: orderType === "limit" ? referenceBid : null,
    extendedHours: false,
    rationale: `Short entry for ${intent.selectedSymbol} based on ${intent.setupType.replaceAll("_", " ")} conditions, with borrow and timing checks applied before execution.`,
    confidence: intent.confidence,
    setupType: intent.setupType,
    latencyProfile: intent.latencyProfile,
    maxSpreadBps: evidence.latency?.maxSpreadBps ?? null,
    maxQuoteAgeMs: evidence.latency?.maxQuoteAgeMs ?? null,
    entryReference:
      evidence.quote?.bidPrice != null
        ? `Use bid-side execution discipline near $${evidence.quote.bidPrice.toFixed(2)}.`
        : "Use the freshest executable quote immediately before submission.",
    invalidation: intent.invalidation,
    coverPlan: intent.coverPlan
  };
}

export async function proposeOrderPlan(
  intent: TradeIntent,
  evidence: EvidencePack,
  shortCase: DebateCase,
  squeezeRiskCase: DebateCase
): Promise<OrderPlan> {
  const coverRequested = intent.action === "buy_to_cover";

  const plan: OrderPlan = await maybeGenerate<OrderPlan>({
    phase: "decision",
    schema: OrderPlanSchema,
    name: "order_plan",
    description: "A single structured short-entry or short-cover order plan.",
    symbol: intent.selectedSymbol,
    prompt: [
      coverRequested
        ? "Synthesize a single short-cover order plan."
        : "Synthesize a single short-selling order plan.",
      coverRequested
        ? "If the short should be exited now, return action=buy_to_cover. Otherwise return action=no_trade with notionalUsd=0."
        : "If the trade should not be entered now, return action=no_trade with notionalUsd=0.",
      "Be strict about borrow eligibility, spread quality, quote freshness, and short-selling execution discipline.",
      "For low-latency opportunities, prefer market DAY orders only when spread and quote freshness are strong; otherwise use a conservative limit or no_trade.",
      JSON.stringify({ intent, evidence, shortCase, squeezeRiskCase }, null, 2)
    ].join("\n\n"),
    fallback: fallbackOrderPlan(intent, evidence)
  });

  return normalizeOrderPlanForWorkflow(intent, plan);
}
