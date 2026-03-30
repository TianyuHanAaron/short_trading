import { appendApproval, getRun, type ApprovalActor, updateStatus } from "@mvp/db";

export async function approveRun(runId: string, actor: ApprovalActor) {
  const run = await getRun(runId);
  if (!run) {
    throw new Error(`Run ${runId} not found`);
  }
  if (run.status !== "awaiting_approval" || !run.orderPlan || !run.riskDecision) {
    throw new Error("Run is not awaiting approval.");
  }

  await appendApproval(runId, actor, "approved", "Operator approved live execution.", {
    orderPlan: run.orderPlan
  });
  await updateStatus(runId, "approved", "Operator approved the live order.");
  return getRun(runId);
}

export async function rejectRun(runId: string, actor: ApprovalActor, note?: string) {
  const run = await getRun(runId);
  if (!run) {
    throw new Error(`Run ${runId} not found`);
  }
  if (run.status !== "awaiting_approval") {
    throw new Error("Run is not awaiting approval.");
  }

  await appendApproval(runId, actor, "rejected", note ?? "Operator rejected live execution.", {
    orderPlan: run.orderPlan
  });
  await updateStatus(runId, "rejected", note ?? "Operator rejected the live order.");
  return getRun(runId);
}
