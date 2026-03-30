"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { AutoEntryPolicyRecord } from "@mvp/domain";
import { formatDateTime, humanizeToken } from "../../lib/format";

type FormState = {
  mode: AutoEntryPolicyRecord["policy"]["mode"];
  notionalUsd: string;
  minScore: string;
  maxCandidatesPerScan: string;
  cooldownMinutes: string;
  requireMarketOpen: boolean;
  requireReadyCandidates: boolean;
  horizon: AutoEntryPolicyRecord["policy"]["horizon"];
  latencyProfile: AutoEntryPolicyRecord["policy"]["latencyProfile"];
  setupPreference: AutoEntryPolicyRecord["policy"]["setupPreference"];
  maxSpreadBps: string;
  universeSize: string;
};

type StatusState =
  | { tone: "success" | "error" | "info"; title: string; detail: string }
  | null;

function createFormState(record: AutoEntryPolicyRecord): FormState {
  return {
    mode: record.policy.mode,
    notionalUsd: String(record.policy.notionalUsd),
    minScore: String(record.policy.minScore),
    maxCandidatesPerScan: String(record.policy.maxCandidatesPerScan),
    cooldownMinutes: String(record.policy.cooldownMinutes),
    requireMarketOpen: record.policy.requireMarketOpen,
    requireReadyCandidates: record.policy.requireReadyCandidates,
    horizon: record.policy.horizon,
    latencyProfile: record.policy.latencyProfile,
    setupPreference: record.policy.setupPreference,
    maxSpreadBps: String(record.policy.maxSpreadBps),
    universeSize: String(record.policy.universeSize)
  };
}

export function AutoEntryPolicyForm({
  initialRecord
}: {
  initialRecord: AutoEntryPolicyRecord;
}) {
  const router = useRouter();
  const [record, setRecord] = useState(initialRecord);
  const [form, setForm] = useState<FormState>(() => createFormState(initialRecord));
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<StatusState>(null);

  function buildPayload() {
    return {
      mode: form.mode,
      notionalUsd: Number(form.notionalUsd),
      minScore: Number(form.minScore),
      maxCandidatesPerScan: Number(form.maxCandidatesPerScan),
      cooldownMinutes: Number(form.cooldownMinutes),
      requireMarketOpen: form.requireMarketOpen,
      requireReadyCandidates: form.requireReadyCandidates,
      horizon: form.horizon,
      latencyProfile: form.latencyProfile,
      setupPreference: form.setupPreference,
      maxSpreadBps: Number(form.maxSpreadBps),
      universeSize: Number(form.universeSize)
    };
  }

  async function savePolicy() {
    setPending(true);
    setStatus({
      tone: "info",
      title: "Saving policy",
      detail: "Writing the auto-entry policy override for the worker and dashboard."
    });

    try {
      const response = await fetch("/api/settings/auto-entry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildPayload())
      });
      const payload = (await response.json()) as { record?: AutoEntryPolicyRecord; error?: string };
      if (!response.ok || !payload.record) {
        throw new Error(payload.error ?? "Policy update failed.");
      }

      setRecord(payload.record);
      setForm(createFormState(payload.record));
      setStatus({
        tone: "success",
        title: "Policy updated",
        detail: "The worker will use this policy on the next scheduled scan."
      });
      router.refresh();
    } catch (error) {
      setStatus({
        tone: "error",
        title: "Policy update failed",
        detail: error instanceof Error ? error.message : "Policy update failed."
      });
    } finally {
      setPending(false);
    }
  }

  async function resetPolicy() {
    setPending(true);
    setStatus({
      tone: "info",
      title: "Resetting policy",
      detail: "Restoring the auto-entry policy back to the `.env` defaults."
    });

    try {
      const response = await fetch("/api/settings/auto-entry", {
        method: "DELETE"
      });
      const payload = (await response.json()) as { record?: AutoEntryPolicyRecord; error?: string };
      if (!response.ok || !payload.record) {
        throw new Error(payload.error ?? "Policy reset failed.");
      }

      setRecord(payload.record);
      setForm(createFormState(payload.record));
      setStatus({
        tone: "success",
        title: "Policy reset",
        detail: "The dashboard and worker are back on the `.env` defaults."
      });
      router.refresh();
    } catch (error) {
      setStatus({
        tone: "error",
        title: "Policy reset failed",
        detail: error instanceof Error ? error.message : "Policy reset failed."
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="stack">
      <div className={`status-banner ${record.source === "runtime_override" ? "success" : "info"}`}>
        <strong>Current auto-entry source: {humanizeToken(record.source)}</strong>
        <span>
          Last updated: {record.updatedAt ? formatDateTime(record.updatedAt) : "Using `.env` defaults"}
        </span>
        <span>Updated by: {record.updatedBy ?? "—"}</span>
      </div>

      {status ? (
        <div className={`status-banner ${status.tone === "error" ? "error" : status.tone === "success" ? "success" : "info"}`}>
          <strong>{status.title}</strong>
          <span>{status.detail}</span>
        </div>
      ) : null}

      <div className="helper-grid">
        <div className="helper-card">
          <strong>What this controls</strong>
          <span className="field-help">
            The worker uses this policy when scheduled scans decide whether to automatically create
            new short-entry runs.
          </span>
        </div>
        <div className="helper-card">
          <strong>Safest rollout</strong>
          <span className="field-help">
            Start with `disabled`, then `paper`, then `live approval`. Only use `live auto` after
            you trust your paper results and broker operations.
          </span>
        </div>
      </div>

      <fieldset className="form-section">
        <legend className="legend">Policy mode</legend>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="mode">Auto-entry mode</label>
            <select
              id="mode"
              value={form.mode}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  mode: event.target.value as FormState["mode"]
                }))
              }
            >
              <option value="disabled">Disabled</option>
              <option value="paper">Paper auto-entry</option>
              <option value="live_approval">Live auto-create with approval</option>
              <option value="live_auto">Live automatic submission</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="horizon">Horizon</label>
            <select
              id="horizon"
              value={form.horizon}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  horizon: event.target.value as FormState["horizon"]
                }))
              }
            >
              <option value="intraday">Intraday</option>
              <option value="swing">Swing</option>
              <option value="position">Position</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="latencyProfile">Latency profile</label>
            <select
              id="latencyProfile"
              value={form.latencyProfile}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  latencyProfile: event.target.value as FormState["latencyProfile"]
                }))
              }
            >
              <option value="low_latency">Low latency</option>
              <option value="standard">Standard</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="setupPreference">Setup preference</label>
            <select
              id="setupPreference"
              value={form.setupPreference}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  setupPreference: event.target.value as FormState["setupPreference"]
                }))
              }
            >
              <option value="auto">Auto-select</option>
              <option value="catalyst_breakdown">Catalyst breakdown</option>
              <option value="failed_rally">Failed rally</option>
              <option value="liquidity_crack">Liquidity crack</option>
              <option value="earnings_deterioration">Earnings deterioration</option>
              <option value="overextended_breakdown">Overextended breakdown</option>
            </select>
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend className="legend">Promotion limits</legend>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="notionalUsd">Notional USD</label>
            <input
              id="notionalUsd"
              type="number"
              min="1"
              step="1"
              value={form.notionalUsd}
              onChange={(event) => setForm((prev) => ({ ...prev, notionalUsd: event.target.value }))}
            />
          </div>
          <div className="field">
            <label htmlFor="minScore">Minimum score</label>
            <input
              id="minScore"
              type="number"
              min="0"
              step="0.1"
              value={form.minScore}
              onChange={(event) => setForm((prev) => ({ ...prev, minScore: event.target.value }))}
            />
          </div>
          <div className="field">
            <label htmlFor="maxCandidatesPerScan">Max candidates per scan</label>
            <input
              id="maxCandidatesPerScan"
              type="number"
              min="1"
              step="1"
              value={form.maxCandidatesPerScan}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, maxCandidatesPerScan: event.target.value }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="cooldownMinutes">Cooldown minutes</label>
            <input
              id="cooldownMinutes"
              type="number"
              min="0"
              step="1"
              value={form.cooldownMinutes}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, cooldownMinutes: event.target.value }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="maxSpreadBps">Max spread (bps)</label>
            <input
              id="maxSpreadBps"
              type="number"
              min="1"
              step="1"
              value={form.maxSpreadBps}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, maxSpreadBps: event.target.value }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="universeSize">Universe slice size</label>
            <input
              id="universeSize"
              type="number"
              min="1"
              step="1"
              value={form.universeSize}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, universeSize: event.target.value }))
              }
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend className="legend">Safety toggles</legend>
        <div className="checkbox-grid">
          <label className="checkbox-card">
            <input
              type="checkbox"
              checked={form.requireMarketOpen}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, requireMarketOpen: event.target.checked }))
              }
            />
            <span className="checkbox-copy">
              <strong>Require market open</strong>
              <span className="field-help">
                Only create new auto-entry runs when Alpaca says the market session is open.
              </span>
            </span>
          </label>

          <label className="checkbox-card">
            <input
              type="checkbox"
              checked={form.requireReadyCandidates}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, requireReadyCandidates: event.target.checked }))
              }
            />
            <span className="checkbox-copy">
              <strong>Require `ready` candidates</strong>
              <span className="field-help">
                Ignore watchlist-only names and only promote candidates that clear the live-timing gates.
              </span>
            </span>
          </label>
        </div>
      </fieldset>

      <div className="inline-actions">
        <button className="button" type="button" disabled={pending} onClick={savePolicy}>
          {pending ? "Saving..." : "Save runtime policy"}
        </button>
        <button className="button secondary" type="button" disabled={pending} onClick={resetPolicy}>
          Reset to `.env` defaults
        </button>
      </div>
    </div>
  );
}
