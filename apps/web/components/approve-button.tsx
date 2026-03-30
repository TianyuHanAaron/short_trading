"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function ApproveButton({ runId }: { runId: string }) {
  const router = useRouter();
  const [pendingAction, setPendingAction] = useState<"approve" | "reject" | null>(null);
  const [message, setMessage] = useState<{
    tone: "success" | "error" | "info";
    text: string;
  } | null>(null);

  async function handleAction(action: "approve" | "reject") {
    setPendingAction(action);
    setMessage({
      tone: "info",
      text: action === "approve" ? "Submitting approval..." : "Submitting rejection..."
    });

    const response = await fetch(`/api/runs/${runId}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body:
        action === "reject"
          ? JSON.stringify({
              note: "Operator rejected live execution from the dashboard."
            })
          : JSON.stringify({})
    });
    const payload = await response.json();
    setPendingAction(null);

    if (!response.ok) {
      setMessage({
        tone: "error",
        text: payload.error ?? `${action} failed.`
      });
      return;
    }

    setMessage({
      tone: "success",
      text:
        action === "approve"
          ? "Live order approved. The worker will submit it shortly."
          : "Live order rejected and closed."
    });
    router.refresh();
  }

  return (
    <div className="stack">
      <div className="inline-actions">
        <button
          className="button"
          type="button"
          disabled={pendingAction !== null}
          onClick={() => handleAction("approve")}
        >
          {pendingAction === "approve" ? "Approving..." : "Approve live order"}
        </button>
        <button
          className="button secondary danger-outline"
          type="button"
          disabled={pendingAction !== null}
          onClick={() => handleAction("reject")}
        >
          {pendingAction === "reject" ? "Rejecting..." : "Reject live order"}
        </button>
      </div>
      {message ? (
        <div
          className={`status-banner ${message.tone}`}
          role={message.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          <strong>{message.tone === "error" ? "Approval action failed" : "Approval update"}</strong>
          <span>{message.text}</span>
        </div>
      ) : null}
    </div>
  );
}
