import { NextRequest, NextResponse } from "next/server";
import { getOptionalOperatorSession } from "../../../../../lib/operator-auth";
import { replaceRunOrderFromWeb } from "../../../../../lib/run-lifecycle";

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
      limitPrice?: number | null;
      timeInForce?: "day" | "gtc";
    };
    const { runId } = await params;
    const run = await replaceRunOrderFromWeb(runId, {
      notionalUsd: payload.notionalUsd,
      limitPrice: payload.limitPrice,
      timeInForce: payload.timeInForce
    });
    return NextResponse.json({ run });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Replacement failed."
      },
      { status: 400 }
    );
  }
}
