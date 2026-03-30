import { getAutoEntryPolicyRecord } from "@mvp/config";
import { createRun, getRun, listRuns } from "@mvp/db";
import { SignalInputSchema } from "@mvp/domain";
import {
  approveRun,
  cancelRunOrder,
  createAutoEntryRunsFromScan,
  createCoverRun,
  processRun,
  reconcileRun,
  replaceRunOrder,
  resumeApprovedRun
} from "@mvp/orchestration";
import { listShortScans, runShortScan } from "@mvp/screener";

function printUsage() {
  console.log(`
Usage:
  pnpm dev:cli -- runs
  pnpm dev:cli -- auto-entry-status
  pnpm dev:cli -- auto-entry-now
  pnpm dev:cli -- scan-now
  pnpm dev:cli -- scans
  pnpm dev:cli -- create-analysis TSLA 100 "short thesis text" "TSLA,NVDA,SMCI"
  pnpm dev:cli -- create-paper TSLA 100 "short thesis text" "TSLA,NVDA,SMCI"
  pnpm dev:cli -- create-live TSLA 100 "short thesis text" "TSLA,NVDA,SMCI"
  pnpm dev:cli -- create-cover <runId> [notionalUsd]
  pnpm dev:cli -- process <runId>
  pnpm dev:cli -- approve <runId>
  pnpm dev:cli -- cancel <runId>
  pnpm dev:cli -- replace <runId> <notionalUsd> [limitPrice]
  pnpm dev:cli -- resume <runId>
  pnpm dev:cli -- reconcile <runId>
  pnpm dev:cli -- show <runId>
  `);
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const normalizedArgs = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;
  const [command, ...args] = normalizedArgs;

  if (!command) {
    printUsage();
    return;
  }

  if (command === "runs") {
    const runs = await listRuns();
    console.table(
      runs.map((run) => ({
        id: run.id,
        symbol: run.tradeIntent?.selectedSymbol ?? run.signal.symbol,
        side: run.orderPlan?.action ?? run.signal.side,
        status: run.status,
        mode: run.signal.mode,
        createdAt: run.createdAt
      }))
    );
    return;
  }

  if (command === "auto-entry-status") {
    const record = await getAutoEntryPolicyRecord();
    console.table([
      {
        source: record.source,
        updatedAt: record.updatedAt ?? "env defaults",
        updatedBy: record.updatedBy ?? "—",
        mode: record.policy.mode,
        notionalUsd: record.policy.notionalUsd,
        minScore: record.policy.minScore,
        maxCandidatesPerScan: record.policy.maxCandidatesPerScan,
        cooldownMinutes: record.policy.cooldownMinutes,
        requireMarketOpen: record.policy.requireMarketOpen,
        requireReadyCandidates: record.policy.requireReadyCandidates,
        horizon: record.policy.horizon,
        latencyProfile: record.policy.latencyProfile,
        setupPreference: record.policy.setupPreference,
        maxSpreadBps: record.policy.maxSpreadBps,
        universeSize: record.policy.universeSize
      }
    ]);
    return;
  }

  if (command === "scan-now") {
    const scan = await runShortScan("manual");
    console.log(JSON.stringify(scan, null, 2));
    return;
  }

  if (command === "auto-entry-now") {
    const scan = await runShortScan("manual");
    const runs = await createAutoEntryRunsFromScan(scan);
    const processed = [];

    for (const run of runs) {
      processed.push(await processRun(run.id));
    }

    console.log(
      JSON.stringify(
        {
          scan: {
            id: scan.id,
            status: scan.status,
            readyCount: scan.readyCount,
            watchCount: scan.watchCount,
            candidateCount: scan.candidateCount
          },
          createdRunIds: runs.map((run) => run.id),
          processedStatuses: processed.map((run) => ({
            id: run?.id,
            symbol: run?.tradeIntent?.selectedSymbol ?? run?.signal.symbol,
            status: run?.status
          }))
        },
        null,
        2
      )
    );
    return;
  }

  if (command === "scans") {
    const scans = await listShortScans();
    console.table(
      scans.map((scan) => ({
        id: scan.id,
        at: scan.at,
        source: scan.source,
        status: scan.status,
        scannedSymbols: scan.scannedSymbols,
        candidateCount: scan.candidateCount,
        topSymbol: scan.topCandidates[0]?.symbol ?? "—",
        topScore: scan.topCandidates[0]?.score ?? "—"
      }))
    );
    return;
  }

  if (command === "create-paper") {
    const [symbol, notionalUsd, thesis, universeSymbols] = args;
    const signal = SignalInputSchema.parse({
      symbol,
      side: "sell",
      focus: "short",
      notionalUsd: Number(notionalUsd),
      thesis,
      horizon: "swing",
      mode: "paper",
      latencyProfile: "low_latency",
      maxSpreadBps: 60,
      maxQuoteAgeMs: 15000,
      universeSymbols: (universeSymbols ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    });
    const run = await createRun(signal);
    console.log(`Created run ${run.id}`);
    return;
  }

  if (command === "create-analysis") {
    const [symbol, notionalUsd, thesis, universeSymbols] = args;
    const signal = SignalInputSchema.parse({
      symbol,
      side: "sell",
      focus: "short",
      notionalUsd: Number(notionalUsd),
      thesis,
      horizon: "swing",
      mode: "analysis",
      latencyProfile: "low_latency",
      maxSpreadBps: 60,
      maxQuoteAgeMs: 15000,
      universeSymbols: (universeSymbols ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    });
    const run = await createRun(signal);
    console.log(`Created run ${run.id}`);
    return;
  }

  if (command === "create-live") {
    const [symbol, notionalUsd, thesis, universeSymbols] = args;
    const signal = SignalInputSchema.parse({
      symbol,
      side: "sell",
      focus: "short",
      notionalUsd: Number(notionalUsd),
      thesis,
      horizon: "swing",
      mode: "live",
      latencyProfile: "low_latency",
      maxSpreadBps: 60,
      maxQuoteAgeMs: 15000,
      universeSymbols: (universeSymbols ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    });
    const run = await createRun(signal);
    console.log(`Created run ${run.id}`);
    return;
  }

  if (command === "process") {
    const [runId] = args;
    if (!runId) {
      throw new Error("runId is required");
    }
    const run = await processRun(runId);
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  if (command === "create-cover") {
    const [runId, notionalUsd] = args;
    if (!runId) {
      throw new Error("runId is required");
    }
    const run = await createCoverRun(runId, {
      notionalUsd: notionalUsd ? Number(notionalUsd) : undefined
    });
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  if (command === "approve") {
    const [runId] = args;
    if (!runId) {
      throw new Error("runId is required");
    }
    const run = await approveRun(runId, {
      actorId: "cli-operator",
      actorLabel: "cli-operator"
    });
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  if (command === "show") {
    const [runId] = args;
    if (!runId) {
      throw new Error("runId is required");
    }
    const run = await getRun(runId);
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  if (command === "resume") {
    const [runId] = args;
    if (!runId) {
      throw new Error("runId is required");
    }
    const run = await resumeApprovedRun(runId);
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  if (command === "cancel") {
    const [runId] = args;
    if (!runId) {
      throw new Error("runId is required");
    }
    const run = await cancelRunOrder(runId);
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  if (command === "replace") {
    const [runId, notionalUsd, limitPrice] = args;
    if (!runId || !notionalUsd) {
      throw new Error("runId and notionalUsd are required");
    }
    const run = await replaceRunOrder(runId, {
      notionalUsd: Number(notionalUsd),
      limitPrice: limitPrice == null ? undefined : Number(limitPrice)
    });
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  if (command === "reconcile") {
    const [runId] = args;
    if (!runId) {
      throw new Error("runId is required");
    }
    const run = await reconcileRun(runId);
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  printUsage();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
