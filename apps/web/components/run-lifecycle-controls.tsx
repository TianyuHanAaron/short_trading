"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type RunLifecycleControlsProps = {
  runId: string;
  canCancel: boolean;
  canReplace: boolean;
  canCreateCover: boolean;
  defaultNotionalUsd: number;
  defaultLimitPrice: number | null;
  defaultTimeInForce: "day" | "gtc";
};

export function RunLifecycleControls({
  runId,
  canCancel,
  canReplace,
  canCreateCover,
  defaultNotionalUsd,
  defaultLimitPrice,
  defaultTimeInForce
}: RunLifecycleControlsProps) {
  const router = useRouter();
  const [pendingAction, setPendingAction] = useState<"cancel" | "replace" | "cover" | null>(null);
  const [message, setMessage] = useState<{
    tone: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const [replaceNotionalUsd, setReplaceNotionalUsd] = useState(String(Math.round(defaultNotionalUsd)));
  const [replaceLimitPrice, setReplaceLimitPrice] = useState(
    defaultLimitPrice == null ? "" : String(defaultLimitPrice)
  );
  const [timeInForce, setTimeInForce] = useState<"day" | "gtc">(defaultTimeInForce);
  const [coverNotionalUsd, setCoverNotionalUsd] = useState(String(Math.round(defaultNotionalUsd)));

  async function handleCancel() {
    setPendingAction("cancel");
    setMessage({ tone: "info", text: "Submitting cancel request to Alpaca..." });

    const response = await fetch(`/api/runs/${runId}/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json" }
    });
    const payload = await response.json();
    setPendingAction(null);

    if (!response.ok) {
      setMessage({ tone: "error", text: payload.error ?? "Cancel request failed." });
      return;
    }

    setMessage({
      tone: "success",
      text: "Cancel request submitted to Alpaca. Broker reconciliation will update the run shortly."
    });
    router.refresh();
  }

  async function handleReplace() {
    setPendingAction("replace");
    setMessage({ tone: "info", text: "Submitting replacement to Alpaca..." });

    const response = await fetch(`/api/runs/${runId}/replace`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        notionalUsd: Number(replaceNotionalUsd),
        limitPrice: replaceLimitPrice === "" ? null : Number(replaceLimitPrice),
        timeInForce
      })
    });
    const payload = await response.json();
    setPendingAction(null);

    if (!response.ok) {
      setMessage({ tone: "error", text: payload.error ?? "Order replacement failed." });
      return;
    }

    setMessage({
      tone: "success",
      text: "Replacement submitted. The run will stay in execution while Alpaca updates the order."
    });
    router.refresh();
  }

  async function handleCreateCover() {
    setPendingAction("cover");
    setMessage({ tone: "info", text: "Creating the short-cover workflow..." });

    const response = await fetch(`/api/runs/${runId}/cover`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        notionalUsd: Number(coverNotionalUsd)
      })
    });
    const payload = await response.json();
    setPendingAction(null);

    if (!response.ok) {
      setMessage({ tone: "error", text: payload.error ?? "Failed to create short-cover run." });
      return;
    }

    if (payload.run?.id) {
      router.push(`/runs/${payload.run.id}`);
      router.refresh();
      return;
    }

    setMessage({ tone: "success", text: "Short-cover run created." });
  }

  return (
    <div className="stack">
      {canCancel ? (
        <div className="stack">
          <h3>Cancel open Alpaca order</h3>
          <p className="muted">
            Use this when the short entry should be withdrawn instead of left working in the book.
          </p>
          <button
            className="button secondary danger-outline"
            type="button"
            disabled={pendingAction !== null}
            onClick={handleCancel}
          >
            {pendingAction === "cancel" ? "Submitting cancel..." : "Cancel broker order"}
          </button>
        </div>
      ) : null}

      {canReplace ? (
        <div className="stack">
          <h3>Replace open limit order</h3>
          <p className="muted">
            Alpaca replacements keep the audit trail intact while tightening size or limit price.
          </p>
          <div className="inline-form">
            <div className="field">
              <label htmlFor="replaceNotionalUsd">Notional USD</label>
              <input
                id="replaceNotionalUsd"
                type="number"
                min="1"
                step="1"
                value={replaceNotionalUsd}
                onChange={(event) => setReplaceNotionalUsd(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="replaceLimitPrice">Limit price</label>
              <input
                id="replaceLimitPrice"
                type="number"
                min="0"
                step="0.01"
                value={replaceLimitPrice}
                onChange={(event) => setReplaceLimitPrice(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="replaceTif">Time in force</label>
              <select
                id="replaceTif"
                value={timeInForce}
                onChange={(event) => setTimeInForce(event.target.value as "day" | "gtc")}
              >
                <option value="day">DAY</option>
                <option value="gtc">GTC</option>
              </select>
            </div>
          </div>
          <button
            className="button"
            type="button"
            disabled={pendingAction !== null}
            onClick={handleReplace}
          >
            {pendingAction === "replace" ? "Submitting replacement..." : "Replace broker order"}
          </button>
        </div>
      ) : null}

      {canCreateCover ? (
        <div className="stack">
          <h3>Create short-cover run</h3>
          <p className="muted">
            This creates a dedicated buy-to-cover workflow so the exit can go back through the
            same bounded AI, broker-aware risk, approval, and reconciliation pipeline.
          </p>
          <div className="inline-form">
            <div className="field">
              <label htmlFor="coverNotionalUsd">Cover notional USD</label>
              <input
                id="coverNotionalUsd"
                type="number"
                min="1"
                step="1"
                value={coverNotionalUsd}
                onChange={(event) => setCoverNotionalUsd(event.target.value)}
              />
            </div>
          </div>
          <button
            className="button secondary"
            type="button"
            disabled={pendingAction !== null}
            onClick={handleCreateCover}
          >
            {pendingAction === "cover" ? "Creating cover run..." : "Create cover run"}
          </button>
        </div>
      ) : null}

      {message ? (
        <div
          className={`status-banner ${message.tone}`}
          role={message.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          <strong>Lifecycle update</strong>
          <span>{message.text}</span>
        </div>
      ) : null}
    </div>
  );
}
