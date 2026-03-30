import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import type { TradingRun } from "@mvp/domain";
import { getRun } from "@mvp/db";
import { ApproveButton } from "../../../components/approve-button";
import { RunLifecycleControls } from "../../../components/run-lifecycle-controls";
import { getOptionalOperatorSession } from "../../../lib/operator-auth";
import {
  compactId,
  formatCurrency,
  formatDateTime,
  formatDurationMs,
  formatPercent,
  humanizeToken,
  statusClass
} from "../../../lib/format";

function FactList({
  items
}: {
  items: Array<{ label: string; value: ReactNode }>;
}) {
  return (
    <dl className="fact-list">
      {items.map((item) => (
        <div className="fact-row" key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function JsonArtifact({
  title,
  subtitle,
  value,
  defaultOpen = false
}: {
  title: string;
  subtitle: string;
  value: unknown;
  defaultOpen?: boolean;
}) {
  return (
    <details className="artifact-details" open={defaultOpen}>
      <summary>
        <span>{title}</span>
        <span className="muted">Raw artifact</span>
      </summary>
      <div className="artifact-body">
        <p className="json-note">{subtitle}</p>
        <div className="pre">{JSON.stringify(value ?? null, null, 2)}</div>
      </div>
    </details>
  );
}

function buildRiskSummary(run: TradingRun) {
  const reasons = run.riskDecision?.reasons ?? [];
  const headline = run.riskDecision?.approved
    ? "Risk allowed execution."
    : reasons[0] ?? "Risk blocked or paused execution.";

  return { headline, reasons };
}

export default async function RunDetailPage({
  params
}: {
  params: Promise<{ runId: string }>;
}) {
  const { runId } = await params;
  const run = await getRun(runId);
  const session = await getOptionalOperatorSession();

  if (!run) {
    notFound();
  }

  const brokerStatus = (
    run.executionResult?.order?.status ??
    run.executionResult?.brokerStatus ??
    ""
  ).toLowerCase();

  const canCancel =
    run.executionResult?.provider === "alpaca" &&
    ["submitted", "accepted", "partially_filled"].includes(run.executionResult.status);
  const canReplace =
    canCancel &&
    run.orderPlan?.orderType === "limit" &&
    run.orderPlan.action === "sell_to_open" &&
    ["new", "accepted", "pending_new", "partially_filled"].includes(brokerStatus);
  const canCreateCover =
    (run.orderPlan?.action === "sell_to_open" || run.tradeIntent?.action === "sell_to_open") &&
    run.status !== "canceled" &&
    run.status !== "rejected" &&
    run.status !== "failed" &&
    (run.evidencePack?.position?.side === "short" ||
      run.executionResult?.status === "filled" ||
      run.status === "completed" ||
      run.status === "executing");
  const showLifecycleControls = canCancel || canReplace || canCreateCover;

  const selectedSymbol = run.tradeIntent?.selectedSymbol ?? run.signal.symbol;
  const riskSummary = buildRiskSummary(run);
  const quote = run.evidencePack?.quote;
  const clock = run.evidencePack?.clock;
  const position = run.evidencePack?.position;
  const executionOrder = run.executionResult?.order;
  const approvalCount = run.approvalEvents?.length ?? 0;
  const latestUpdate = run.executionResult?.tradeUpdates?.at(-1);

  return (
    <main className="page">
      <Link href="/" className="muted">
        ← Back to runs
      </Link>

      <section className="hero" style={{ marginTop: 20 }}>
        <span className="eyebrow">Run detail</span>
        <h1>
          {(run.orderPlan?.action ?? "short_focus").replaceAll("_", " ").toUpperCase()}{" "}
          {selectedSymbol}
        </h1>
        <p>{run.signal.thesis}</p>
        <div className="meta">
          <span className={`pill ${run.status}`}>{humanizeToken(run.status)}</span>
          <span>Run ID: <strong>{compactId(run.id)}</strong></span>
          <span>Mode: <strong>{humanizeToken(run.signal.mode)}</strong></span>
          <span>Requested: <strong>{formatCurrency(run.signal.notionalUsd)}</strong></span>
          <span>Latency: <strong>{humanizeToken(run.signal.latencyProfile)}</strong></span>
          <span>Created: <strong>{formatDateTime(run.createdAt)}</strong></span>
        </div>
      </section>

      <section className="summary-strip" aria-label="Run summary">
        <article className="summary-card">
          <span className="eyebrow">Broker state</span>
          <strong>{humanizeToken(run.executionResult?.brokerStatus ?? run.executionResult?.status ?? "not submitted")}</strong>
          <p>Tracks the latest status returned by Alpaca or the execution adapter.</p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Latest quote</span>
          <strong>{formatCurrency(quote?.lastTradePrice ?? quote?.minuteClose ?? quote?.midPrice)}</strong>
          <p>
            Spread {quote?.spreadBps == null ? "—" : `${quote.spreadBps.toFixed(2)} bps`} · quote age{" "}
            {formatDurationMs(quote?.quoteAgeMs)}
          </p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Order plan</span>
          <strong>{humanizeToken(run.orderPlan?.action ?? "no_trade")}</strong>
          <p>
            {run.orderPlan?.orderType ? `${humanizeToken(run.orderPlan.orderType)} · ` : ""}
            {formatCurrency(run.orderPlan?.notionalUsd ?? run.signal.notionalUsd)}
          </p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Approval state</span>
          <strong>{approvalCount}</strong>
          <p>{approvalCount === 1 ? "approval event logged" : "approval events logged"}</p>
        </article>
      </section>

      {run.status === "awaiting_approval" ? (
        <section className="card" style={{ marginBottom: 18 }}>
          <div className="card-header">
            <span className="eyebrow">Approval required</span>
            <h2>Live order is paused before broker submission.</h2>
            <p className="muted">
              Review account state, borrow readiness, and the proposed order before sending this
              run into live execution.
            </p>
          </div>
          {session ? (
            <ApproveButton runId={run.id} />
          ) : (
            <Link href={`/login?next=${encodeURIComponent(`/runs/${run.id}`)}`} className="button">
              Sign in to approve
            </Link>
          )}
        </section>
      ) : null}

      {showLifecycleControls ? (
        <section className="card" style={{ marginBottom: 18 }}>
          <div className="card-header">
            <span className="eyebrow">Lifecycle controls</span>
            <h2>Manage the active short workflow.</h2>
            <p className="muted">
              These actions keep the operator inside the same audited run instead of creating
              broker-side drift through manual intervention.
            </p>
          </div>
          {session ? (
            <RunLifecycleControls
              runId={run.id}
              canCancel={Boolean(canCancel)}
              canReplace={Boolean(canReplace)}
              canCreateCover={Boolean(canCreateCover)}
              defaultNotionalUsd={run.orderPlan?.notionalUsd ?? run.signal.notionalUsd}
              defaultLimitPrice={run.orderPlan?.limitPrice ?? null}
              defaultTimeInForce={run.orderPlan?.timeInForce ?? "day"}
            />
          ) : (
            <Link href={`/login?next=${encodeURIComponent(`/runs/${run.id}`)}`} className="button">
              Sign in to manage this run
            </Link>
          )}
        </section>
      ) : null}

      <section className="detail-grid">
        <article className="card">
          <div className="card-header">
            <span className="eyebrow">Decision summary</span>
            <h3>What the workflow decided</h3>
          </div>
          <FactList
            items={[
              { label: "Selected symbol", value: selectedSymbol },
              { label: "Run origin", value: humanizeToken(run.signal.origin) },
              { label: "Approval strategy", value: humanizeToken(run.signal.approvalStrategy) },
              { label: "Intent action", value: humanizeToken(run.tradeIntent?.action) },
              { label: "Setup type", value: humanizeToken(run.tradeIntent?.setupType) },
              { label: "Order action", value: humanizeToken(run.orderPlan?.action) },
              { label: "Time in force", value: humanizeToken(run.orderPlan?.timeInForce) },
              { label: "Limit price", value: formatCurrency(run.orderPlan?.limitPrice) }
            ]}
          />
        </article>

        <article className="card">
          <div className="card-header">
            <span className="eyebrow">Risk summary</span>
            <h3>Why it passed, paused, or failed</h3>
          </div>
          <p>{riskSummary.headline}</p>
          <p className="muted">
            Approval mode: {humanizeToken(run.riskDecision?.approvalMode ?? "none")}
          </p>
          <ul className="checkpoint-list">
            {riskSummary.reasons.length === 0 ? (
              <li>No explicit risk reasons were recorded for this run.</li>
            ) : (
              riskSummary.reasons.map((reason) => <li key={reason}>{reason}</li>)
            )}
          </ul>
        </article>

        <article className="card">
          <div className="card-header">
            <span className="eyebrow">Market timing</span>
            <h3>Quote and session readiness</h3>
          </div>
          <FactList
            items={[
              { label: "Market open", value: clock?.isOpen == null ? "—" : clock.isOpen ? "Yes" : "No" },
              { label: "Next open", value: formatDateTime(clock?.nextOpen) },
                {
                  label: "Last price",
                  value: formatCurrency(quote?.lastTradePrice ?? quote?.minuteClose ?? quote?.midPrice)
                },
              {
                label: "Spread",
                value: quote?.spreadBps == null ? "—" : `${quote.spreadBps.toFixed(2)} bps`
              },
              { label: "Quote age", value: formatDurationMs(quote?.quoteAgeMs) },
              {
                label: "Range position",
                value: quote?.intradayRangePositionPct == null ? "—" : formatPercent(quote.intradayRangePositionPct)
              }
            ]}
          />
        </article>

        <article className="card">
          <div className="card-header">
            <span className="eyebrow">Broker readiness</span>
            <h3>Borrow and account checks</h3>
          </div>
          <FactList
            items={[
              { label: "Account status", value: run.evidencePack?.account?.status ?? "—" },
              {
                label: "Buying power",
                value: formatCurrency(run.evidencePack?.account?.buyingPower)
              },
              { label: "Asset tradable", value: run.evidencePack?.asset?.tradable ? "Yes" : "No" },
              { label: "Shortable", value: run.evidencePack?.asset?.shortable ? "Yes" : "No" },
              { label: "Easy to borrow", value: run.evidencePack?.asset?.easyToBorrow ? "Yes" : "No" },
              { label: "Marginable", value: run.evidencePack?.asset?.marginable ? "Yes" : "No" }
            ]}
          />
        </article>

        <article className="card">
          <div className="card-header">
            <span className="eyebrow">Position context</span>
            <h3>Existing broker exposure</h3>
          </div>
          <FactList
            items={[
              { label: "Current side", value: position?.side ?? "flat" },
              { label: "Current qty", value: position?.qty ?? "—" },
              { label: "Average entry", value: formatCurrency(position?.avgEntryPrice) },
              { label: "Market value", value: formatCurrency(position?.marketValue) },
              {
                label: "Unrealized P&L",
                value: (
                  <span className={statusClass(position?.unrealizedPl)}>
                    {formatCurrency(position?.unrealizedPl)}
                  </span>
                )
              },
              {
                label: "Recent open orders",
                value: run.evidencePack?.recentOrders?.length ?? 0
              }
            ]}
          />
        </article>

        <article className="card">
          <div className="card-header">
            <span className="eyebrow">Execution state</span>
            <h3>Latest broker order snapshot</h3>
          </div>
          <FactList
            items={[
              { label: "Provider", value: run.executionResult?.provider ?? "—" },
              { label: "Broker order ID", value: compactId(executionOrder?.id ?? run.executionResult?.brokerOrderId) },
              { label: "Status", value: humanizeToken(executionOrder?.status ?? run.executionResult?.status) },
              { label: "Submitted", value: formatDateTime(executionOrder?.submittedAt) },
              { label: "Filled qty", value: executionOrder?.filledQty ?? "—" },
              {
                label: "Avg fill price",
                value: formatCurrency(executionOrder?.filledAvgPrice)
              }
            ]}
          />
        </article>

        <article className="card">
          <div className="card-header">
            <span className="eyebrow">Latest broker event</span>
            <h3>Most recent trade update</h3>
          </div>
          {latestUpdate ? (
            <FactList
              items={[
                { label: "Event", value: humanizeToken(latestUpdate.event) },
                { label: "Timestamp", value: formatDateTime(latestUpdate.timestamp) },
                { label: "Order status", value: humanizeToken(latestUpdate.order?.status) },
                { label: "Filled qty", value: latestUpdate.order?.filledQty ?? "—" },
                { label: "Filled avg", value: formatCurrency(latestUpdate.order?.filledAvgPrice) }
              ]}
            />
          ) : (
            <p className="muted">No trade updates have been recorded for this run yet.</p>
          )}
        </article>

        <article className="card">
          <div className="card-header">
            <span className="eyebrow">Thesis</span>
            <h3>Short case and squeeze adversary</h3>
          </div>
          <div className="stack tight">
            <div>
              <strong>Short thesis</strong>
              <p className="muted">
                {run.bullCase?.summary ?? "No structured short-thesis summary was stored for this run."}
              </p>
            </div>
            <div>
              <strong>Squeeze adversary</strong>
              <p className="muted">
                {run.bearCase?.summary ?? "No structured squeeze-risk summary was stored for this run."}
              </p>
            </div>
          </div>
        </article>
      </section>

      <section className="page-row" style={{ marginTop: 24 }}>
        <div className="section-heading">
          <span className="eyebrow">Artifacts</span>
          <h2>Inspect the raw workflow data</h2>
          <p>
            These sections keep the full machine-readable payloads available without overwhelming
            the main operational view.
          </p>
        </div>

        <JsonArtifact
          title="Trade intent"
          subtitle="Normalized short intent after the scout and model repair layer."
          value={run.tradeIntent}
          defaultOpen
        />
        <JsonArtifact
          title="Evidence pack"
          subtitle="Broker, market data, timing, and recent-order context assembled before decision."
          value={run.evidencePack}
        />
        <JsonArtifact
          title="Order plan"
          subtitle="Structured short-entry or buy-to-cover plan after the decision phase."
          value={run.orderPlan}
        />
        <JsonArtifact
          title="Risk decision"
          subtitle="Deterministic risk gates and the reasons they allowed or blocked execution."
          value={run.riskDecision}
        />
        <JsonArtifact
          title="Execution result"
          subtitle="Execution-layer record including broker identifiers and mapped statuses."
          value={run.executionResult}
        />
        <JsonArtifact
          title="Approval history"
          subtitle="Operator actions captured while this run moved through live gating."
          value={run.approvalEvents ?? []}
        />
        <JsonArtifact
          title="Audit trail"
          subtitle="End-to-end audit entries written by the workflow and reconciliation layers."
          value={run.auditEvents}
        />
      </section>
    </main>
  );
}
