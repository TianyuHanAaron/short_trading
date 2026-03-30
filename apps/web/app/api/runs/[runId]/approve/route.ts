import { NextRequest, NextResponse } from "next/server";
import { approveRun } from "@mvp/orchestration/approval";
import { getOptionalOperatorSession } from "../../../../../lib/operator-auth";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string }> }
) {
  try {
    const session = await getOptionalOperatorSession();
    if (!session) {
      return NextResponse.json({ error: "Operator sign-in is required." }, { status: 401 });
    }
    const { runId } = await params;
    const run = await approveRun(runId, {
      actorId: session.actorId,
      actorLabel: session.actorLabel
    });
    return NextResponse.json({ run });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Approval failed."
      },
      { status: 400 }
    );
  }
}
