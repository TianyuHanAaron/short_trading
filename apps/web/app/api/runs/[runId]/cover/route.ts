import { NextRequest, NextResponse } from "next/server";
import { getOptionalOperatorSession } from "../../../../../lib/operator-auth";
import { createCoverRunFromWeb } from "../../../../../lib/run-lifecycle";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> }
) {
  try {
    const session = await getOptionalOperatorSession();
    if (!session) {
      return NextResponse.json({ error: "Operator sign-in is required." }, { status: 401 });
    }

    const payload = (await request.json().catch(() => ({}))) as {
      notionalUsd?: number;
      thesis?: string;
      mode?: "analysis" | "paper" | "live";
    };
    const { runId } = await params;
    const run = await createCoverRunFromWeb(runId, {
      notionalUsd: payload.notionalUsd,
      thesis: payload.thesis,
      mode: payload.mode
    });
    return NextResponse.json({ run }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Failed to create cover run."
      },
      { status: 400 }
    );
  }
}
