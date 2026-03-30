import Link from "next/link";
import { listRuns } from "@mvp/db";
import { requireOperatorSession } from "../../lib/operator-auth";
import { formatCurrency, formatDateTime, humanizeToken } from "../../lib/format";

export default async function ApprovalsPage() {
  await requireOperatorSession("/approvals");
  const runs = (await listRuns()).filter((run) => run.status === "awaiting_approval");

  return (
    <main className="page">
      <section className="hero">
        <span className="eyebrow">Approvals</span>
        <h1>Live orders waiting on an operator.</h1>
        <p>
          This queue is the last human checkpoint before a live order leaves the decision layer
        and enters the execution adapter.
        </p>
      </section>

      <section className="summary-strip" aria-label="Approval queue summary">
        <article className="summary-card">
          <span className="eyebrow">Waiting now</span>
          <strong>{runs.length}</strong>
          <p>Runs currently paused for a human decision before live broker submission.</p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Operator reminder</span>
          <strong>Review exposure</strong>
          <p>Check account buying power, existing shorts, borrow readiness, and recent open orders first.</p>
        </article>
      </section>

      <section className="card">
        {runs.length === 0 ? (
          <p className="muted">No runs are currently waiting for approval.</p>
        ) : (
          <div className="run-list">
            {runs.map((run) => (
              <Link key={run.id} href={`/runs/${run.id}`} className="run-card">
                <header>
                  <div>
                    <div className="eyebrow">Live approval required</div>
                    <h3>
                      {(run.orderPlan?.action ?? "short_focus").replaceAll("_", " ").toUpperCase()}{" "}
                      {run.tradeIntent?.selectedSymbol ?? run.signal.symbol}
                    </h3>
                  </div>
                  <span className="pill awaiting_approval">awaiting approval</span>
                </header>
                <p>{run.signal.thesis}</p>
                <div className="meta">
                  <span>Requested: <strong>{formatCurrency(run.signal.notionalUsd)}</strong></span>
                  <span>Proposed: <strong>{formatCurrency(run.orderPlan?.notionalUsd ?? run.signal.notionalUsd)}</strong></span>
                  <span>Action: <strong>{humanizeToken(run.orderPlan?.action)}</strong></span>
                  <span>{formatDateTime(run.createdAt)}</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
