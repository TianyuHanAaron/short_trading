import { NextRequest, NextResponse } from "next/server";
import { rejectRun } from "@mvp/orchestration/approval";
import { getOptionalOperatorSession } from "../../../../../lib/operator-auth";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> }
) {
  try {
    const session = await getOptionalOperatorSession();
    if (!session) {
      return NextResponse.json({ error: "Operator sign-in is required." }, { status: 401 });
    }
    const payload = (await request.json().catch(() => ({}))) as { note?: string };
    const { runId } = await params;
    const run = await rejectRun(
      runId,
      {
        actorId: session.actorId,
        actorLabel: session.actorLabel
      },
      payload.note
    );
    return NextResponse.json({ run });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Rejection failed."
      },
      { status: 400 }
    );
  }
}
