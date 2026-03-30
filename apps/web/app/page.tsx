import Link from "next/link";
import { getAutoEntryPolicyRecord } from "@mvp/config";
import { listRuns } from "@mvp/db";
import { SignalForm } from "../components/signal-form";
import { getOptionalOperatorSession } from "../lib/operator-auth";
import { humanizeToken } from "../lib/format";

export default async function HomePage() {
  const runs = await listRuns();
  const autoEntryPolicy = await getAutoEntryPolicyRecord();
  const session = await getOptionalOperatorSession();
  const awaitingApprovalCount = runs.filter((run) => run.status === "awaiting_approval").length;
  const executingCount = runs.filter((run) => run.status === "executing").length;
  const recentCompletedCount = runs.filter((run) => run.status === "completed").length;
  const liveRunCount = runs.filter((run) => run.signal.mode === "live").length;
  const autoEntryModeLabel =
    autoEntryPolicy.policy.mode === "disabled"
      ? "Manual only"
      : humanizeToken(autoEntryPolicy.policy.mode);

  return (
    <main className="page">
      <section className="hero">
        <span className="eyebrow">shortTrading</span>
        <h1>Find and trade short-selling opportunities with bounded execution.</h1>
        <p>
          This local MVP scouts short candidates, tests bearish and squeeze-risk cases, validates
          borrow and execution timing on Alpaca, and only then produces a short-entry or
          buy-to-cover order plan. Live mode pauses for approval and the worker keeps reconciling
          broker state until the order reaches a terminal status.
        </p>
        <div className="hero-actions">
          <Link className="button" href="#create-run">
            Start a new run
          </Link>
          <Link className="button secondary" href="/screener">
            Open screener
          </Link>
          <Link className="button secondary" href="/settings">
            Tune auto-entry
          </Link>
          <Link className="button secondary" href="/observability">
            Review observability
          </Link>
        </div>
      </section>

      <section className="summary-strip" aria-label="Run summary">
        <article className="summary-card">
          <span className="eyebrow">Awaiting approval</span>
          <strong>{awaitingApprovalCount}</strong>
          <p>Live orders waiting on an operator before they can reach the broker.</p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Executing now</span>
          <strong>{executingCount}</strong>
          <p>Runs actively reconciling with Alpaca or waiting on broker updates.</p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Completed runs</span>
          <strong>{recentCompletedCount}</strong>
          <p>Completed workflows that made it through risk, execution, and reconciliation.</p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Live-mode runs</span>
          <strong>{liveRunCount}</strong>
          <p>Runs created with live intent that required stronger operator controls.</p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Auto-entry policy</span>
          <strong>{autoEntryModeLabel}</strong>
          <p>
            {autoEntryPolicy.policy.mode === "disabled"
              ? "Scheduled scans will rank candidates but won’t open new runs automatically."
              : "Scheduled scans can promote ready short candidates into controlled runs."}
          </p>
        </article>
      </section>

      <section className="grid">
        <div className="card" id="create-run">
          <div className="card-header">
            <span className="eyebrow">Create</span>
            <h2>Create a run</h2>
            <p className="muted">
              Use the form to open a new short-entry search or start a structured buy-to-cover
              workflow. The system defaults to safe, low-friction paper validation.
            </p>
          </div>
          <SignalForm canUseLiveMode={Boolean(session)} />
        </div>

        <div className="page-row">
          <section className="card">
            <div className="section-row">
              <div className="card-header">
                <span className="eyebrow">Operate</span>
                <h2>Recent runs</h2>
                <p className="muted">
                  Keep an eye on active broker workflows, rejections caused by timing or borrow
                  constraints, and runs that need manual approval.
                </p>
              </div>
              <div className="quick-links">
                <Link className="button secondary" href="/approvals">
                  Review approvals
                </Link>
                <Link className="button secondary" href="/orders">
                  Broker orders
                </Link>
              </div>
            </div>
          <div className="run-list">
            {runs.length === 0 ? (
              <p className="muted">No runs yet. Create one from the form to start the workflow.</p>
            ) : (
              runs.map((run) => (
                <Link key={run.id} href={`/runs/${run.id}`} className="run-card">
                  <header>
                    <div>
                      <div className="eyebrow">{run.signal.mode} mode</div>
                      <h3>
                        {(run.orderPlan?.action ?? "short-focus").replaceAll("_", " ").toUpperCase()}{" "}
                        {run.tradeIntent?.selectedSymbol ?? run.signal.symbol}
                      </h3>
                    </div>
                    <span className={`pill ${run.status}`}>{humanizeToken(run.status)}</span>
                  </header>
                  <p>{run.signal.thesis}</p>
                  <div className="meta">
                    <span>Requested notional: <strong>${run.signal.notionalUsd}</strong></span>
                    <span>Latency: <strong>{humanizeToken(run.signal.latencyProfile)}</strong></span>
                    <span>Origin: <strong>{humanizeToken(run.signal.origin)}</strong></span>
                    <span>Broker: <strong>{humanizeToken(run.executionResult?.brokerStatus ?? run.executionResult?.status ?? "—")}</strong></span>
                    <span>Created: <strong>{new Date(run.createdAt).toLocaleString()}</strong></span>
                  </div>
                </Link>
              ))
            )}
          </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="eyebrow">Workflow</span>
              <h2>What to do next</h2>
            </div>
            <ol className="checkpoint-list">
              <li>Run the screener first when you want the system to rank fresh short candidates.</li>
              <li>Use paper mode for execution rehearsals and live mode only after operator sign-in.</li>
              <li>Watch the run detail page for borrow, spread, quote age, and market-hours blockers.</li>
              <li>Approve live orders only after checking account exposure, existing positions, and broker order state.</li>
            </ol>
          </section>
        </div>
      </section>
    </main>
  );
}
