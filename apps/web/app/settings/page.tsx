import Link from "next/link";
import { getAutoEntryPolicyRecord } from "@mvp/config";
import { AutoEntryPolicyForm } from "../../components/settings/auto-entry-policy-form";
import { requireOperatorSession } from "../../lib/operator-auth";
import { formatDateTime, humanizeToken } from "../../lib/format";

export default async function SettingsPage() {
  const session = await requireOperatorSession("/settings");
  const record = await getAutoEntryPolicyRecord();

  return (
    <main className="page">
      <section className="hero">
        <span className="eyebrow">Settings</span>
        <h1>Control the automatic short-entry policy.</h1>
        <p>
          This page lets you tune how scheduled scans promote short candidates into fresh runs.
          Runtime overrides update the worker and dashboard together without touching `.env`.
        </p>
      </section>

      <section className="summary-strip" aria-label="Auto-entry settings summary">
        <article className="summary-card">
          <span className="eyebrow">Current source</span>
          <strong>{humanizeToken(record.source)}</strong>
          <p>
            {record.source === "runtime_override"
              ? "The worker is using a saved runtime override instead of the `.env` defaults."
              : "The worker is using the policy configured in `.env`."}
          </p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Active mode</span>
          <strong>{humanizeToken(record.policy.mode)}</strong>
          <p>
            `paper` opens safe simulated broker runs. `live approval` still pauses for an operator.
          </p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Last update</span>
          <strong>{record.updatedAt ? formatDateTime(record.updatedAt) : "Using `.env` defaults"}</strong>
          <p>Signed-in operator: {session.actorLabel}</p>
        </article>
      </section>

      <section className="grid">
        <section className="card">
          <div className="card-header">
            <span className="eyebrow">Auto-entry</span>
            <h2>Runtime policy</h2>
            <p className="muted">
              Use this control panel to safely stage automation changes. Keep `live auto`
              disabled until your paper results, borrow checks, and broker operations are stable.
            </p>
          </div>
          <AutoEntryPolicyForm initialRecord={record} />
        </section>

        <section className="card">
          <div className="card-header">
            <span className="eyebrow">Operator checklist</span>
            <h2>Before enabling more automation</h2>
          </div>
          <ol className="checkpoint-list">
            <li>Keep the worker running so scheduled scans, promotions, and reconciliations stay in sync.</li>
            <li>Validate paper auto-entry first and confirm scans produce sensible `ready` candidates during market hours.</li>
            <li>Review `/observability` and `/orders` after each policy change so you catch unwanted promotions quickly.</li>
            <li>Use `/approvals` or `live approval` mode before considering `live auto` for real broker submission.</li>
          </ol>
          <div className="inline-actions">
            <Link className="button secondary" href="/screener">
              Review screener
            </Link>
            <Link className="button secondary" href="/observability">
              Open observability
            </Link>
          </div>
        </section>
      </section>
    </main>
  );
}
