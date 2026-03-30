import { NextRequest, NextResponse } from "next/server";
import { getOptionalOperatorSession } from "../../../../../lib/operator-auth";
import { cancelRunOrderFromWeb } from "../../../../../lib/run-lifecycle";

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
    const run = await cancelRunOrderFromWeb(runId);
    return NextResponse.json({ run });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Cancel request failed."
      },
      { status: 400 }
    );
  }
}
