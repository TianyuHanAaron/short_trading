"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type FormState = {
  symbol: string;
  thesis: string;
  notionalUsd: string;
  workflow: "open_short" | "cover_short";
  horizon: "intraday" | "swing" | "position";
  mode: "paper" | "live" | "analysis";
  setupPreference:
    | "auto"
    | "catalyst_breakdown"
    | "failed_rally"
    | "liquidity_crack"
    | "earnings_deterioration"
    | "overextended_breakdown";
  latencyProfile: "standard" | "low_latency";
  maxSpreadBps: string;
  universeSymbols: string;
};

type StatusState =
  | { tone: "success" | "error" | "info"; title: string; detail: string }
  | null;

const openShortThesis =
  "Weak tape, unstable intraday rallies, and a catalyst-heavy headline profile make this universe worth screening for short entries.";

const coverShortThesis =
  "Manage an active short position and buy to cover only if squeeze risk, thesis deterioration, or broker constraints justify exit.";

const initialState: FormState = {
  symbol: "TSLA",
  thesis: openShortThesis,
  notionalUsd: "150",
  workflow: "open_short",
  horizon: "swing",
  mode: "paper",
  setupPreference: "auto",
  latencyProfile: "low_latency",
  maxSpreadBps: "60",
  universeSymbols: "TSLA,NVDA,SMCI"
};

function normalizeSymbols(value: string) {
  return value
    .split(",")
    .map((entry) => entry.trim().toUpperCase())
    .filter(Boolean);
}

export function SignalForm({ canUseLiveMode }: { canUseLiveMode: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(initialState);
  const [status, setStatus] = useState<StatusState>(null);
  const [pending, setPending] = useState(false);

  const normalizedUniverse = useMemo(() => normalizeSymbols(form.universeSymbols), [form.universeSymbols]);
  const validationMessage = useMemo(() => {
    if (!form.symbol.trim()) {
      return "A primary symbol is required.";
    }

    if (!form.thesis.trim()) {
      return "Add a short thesis or cover rationale so the agents have context.";
    }

    if (!Number.isFinite(Number(form.notionalUsd)) || Number(form.notionalUsd) <= 0) {
      return "Notional must be a positive dollar amount.";
    }

    if (!Number.isFinite(Number(form.maxSpreadBps)) || Number(form.maxSpreadBps) <= 0) {
      return "Max spread must be a positive number of basis points.";
    }

    if (normalizedUniverse.length === 0) {
      return "Add at least one symbol to the scouting universe.";
    }

    return null;
  }, [form.maxSpreadBps, form.notionalUsd, form.symbol, form.thesis, normalizedUniverse]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (validationMessage) {
      setStatus({
        tone: "error",
        title: "Please fix the request first.",
        detail: validationMessage
      });
      return;
    }

    setPending(true);
    setStatus({
      tone: "info",
      title: "Creating run",
      detail: "The request is being sent to the backend and will redirect once the run is created."
    });

    const response = await fetch("/api/signals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...form,
        symbol: form.symbol.trim().toUpperCase(),
        side: form.workflow === "cover_short" ? "buy" : "sell",
        focus: "short",
        notionalUsd: Number(form.notionalUsd),
        maxSpreadBps: Number(form.maxSpreadBps),
        universeSymbols: normalizedUniverse
      })
    });

    const payload = await response.json();
    setPending(false);

    if (!response.ok) {
      setStatus({
        tone: "error",
        title: "Run creation failed",
        detail: payload.error ?? "The backend could not create the run."
      });
      return;
    }

    setStatus({
      tone: "success",
      title: "Run created",
      detail: `Opening run ${payload.run.id}.`
    });
    router.push(`/runs/${payload.run.id}`);
    router.refresh();
  }

  return (
    <form className="stack" onSubmit={handleSubmit} aria-describedby="signal-form-guidance">
      <p id="signal-form-guidance" className="field-help">
        Use paper mode for execution rehearsal, live mode for operator-gated submission, and
        analysis mode when you only want the research stack.
      </p>

      <fieldset className="form-section">
        <legend className="legend">Trade request</legend>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="symbol">Primary symbol</label>
            <input
              id="symbol"
              value={form.symbol}
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="TSLA"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, symbol: event.target.value.toUpperCase() }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="workflow">Workflow</label>
            <select
              id="workflow"
              value={form.workflow}
              onChange={(event) =>
                setForm((prev) => {
                  const nextWorkflow = event.target.value as FormState["workflow"];
                  return {
                    ...prev,
                    workflow: nextWorkflow,
                    thesis:
                      nextWorkflow === "cover_short"
                        ? coverShortThesis
                        : prev.workflow === "cover_short"
                          ? openShortThesis
                          : prev.thesis
                  };
                })
              }
            >
              <option value="open_short">Open short</option>
              <option value="cover_short">Cover short</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="mode">Execution mode</label>
            <select
              id="mode"
              value={form.mode}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, mode: event.target.value as FormState["mode"] }))
              }
            >
              <option value="analysis">Analysis only</option>
              <option value="paper">Paper</option>
              <option value="live" disabled={!canUseLiveMode}>
                Live
              </option>
            </select>
            {!canUseLiveMode ? (
              <span className="field-help">
                Operator sign-in is required before live runs can be created from the dashboard.
              </span>
            ) : null}
          </div>
          <div className="field">
            <label htmlFor="horizon">Horizon</label>
            <select
              id="horizon"
              value={form.horizon}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, horizon: event.target.value as FormState["horizon"] }))
              }
            >
              <option value="intraday">Intraday</option>
              <option value="swing">Swing</option>
              <option value="position">Position</option>
            </select>
          </div>
        </div>
        <div className="helper-grid" aria-label="Workflow guidance">
          <div className="helper-card">
            <strong>{form.workflow === "cover_short" ? "Cover management" : "Short discovery"}</strong>
            <span className="field-help">
              {form.workflow === "cover_short"
                ? "Use this when you already have short exposure and want a structured buy-to-cover decision."
                : "Use this when you want the screener and agents to choose the best short candidate first."}
            </span>
          </div>
          <div className="helper-card">
            <strong>{form.mode === "live" ? "Live safeguards" : "Safer validation path"}</strong>
            <span className="field-help">
              {form.mode === "live"
                ? "Live mode still pauses for operator approval before broker submission."
                : "Analysis and paper modes are the fastest way to validate thesis quality and broker readiness."}
            </span>
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend className="legend">Execution guardrails</legend>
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
              <option value="auto">Auto-select best short setup</option>
              <option value="catalyst_breakdown">Catalyst breakdown</option>
              <option value="failed_rally">Failed rally</option>
              <option value="liquidity_crack">Liquidity crack</option>
              <option value="earnings_deterioration">Earnings deterioration</option>
              <option value="overextended_breakdown">Overextended breakdown</option>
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
            <label htmlFor="maxSpreadBps">Max spread (bps)</label>
            <input
              id="maxSpreadBps"
              type="number"
              min="1"
              step="1"
              value={form.maxSpreadBps}
              onChange={(event) => setForm((prev) => ({ ...prev, maxSpreadBps: event.target.value }))}
            />
          </div>
        </div>
        <div className="helper-card">
          <strong>Current focus</strong>
          <span className="field-help">
            {form.workflow === "cover_short"
              ? "Cover workflows are allowed to buy to cover only when the exit is justified by squeeze risk, thesis erosion, or broker constraints."
              : "New runs are optimized for short entry discovery and blocked if timing, spread, or borrow conditions look weak."}
          </span>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend className="legend">Universe and rationale</legend>
        <div className="field">
          <label htmlFor="universeSymbols">Short universe</label>
          <input
            id="universeSymbols"
            value={form.universeSymbols}
            spellCheck={false}
            placeholder="TSLA,NVDA,SMCI"
            onChange={(event) =>
              setForm((prev) => ({ ...prev, universeSymbols: event.target.value.toUpperCase() }))
            }
          />
          <span className="field-help">
            {form.workflow === "cover_short"
              ? "Use one symbol for a targeted cover workflow, or a tight list if you want the system to decide which short should be managed first."
              : "Comma-separated symbols to scout before the system chooses the strongest short setup."}
          </span>
        </div>
        <div className="helper-grid" aria-label="Universe preview">
          {normalizedUniverse.slice(0, 6).map((symbol) => (
            <div key={symbol} className="helper-card">
              <strong>{symbol}</strong>
              <span className="field-help">Included in the comparison universe.</span>
            </div>
          ))}
          {normalizedUniverse.length === 0 ? (
            <div className="helper-card">
              <strong>No symbols yet</strong>
              <span className="field-help">Add at least one symbol so the run has a market to inspect.</span>
            </div>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor="thesis">Thesis</label>
          <textarea
            id="thesis"
            value={form.thesis}
            placeholder="Describe why downside or cover urgency deserves review."
            onChange={(event) => setForm((prev) => ({ ...prev, thesis: event.target.value }))}
          />
        </div>
      </fieldset>

      <button className="button" type="submit" disabled={pending}>
        {pending
          ? "Creating run..."
          : form.workflow === "cover_short"
            ? "Create short-cover run"
            : "Create short-opportunity run"}
      </button>

      {status ? (
        <div
          className={`status-banner ${status.tone}`}
          role={status.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          <strong>{status.title}</strong>
          <span>{status.detail}</span>
        </div>
      ) : null}
    </form>
  );
}
