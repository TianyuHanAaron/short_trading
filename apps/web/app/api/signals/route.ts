import { NextRequest, NextResponse } from "next/server";
import { createRun } from "@mvp/db";
import { SignalInputSchema } from "@mvp/domain";
import { getOptionalOperatorSession } from "../../../lib/operator-auth";

export async function POST(request: NextRequest) {
  try {
    const payload = await request.json();
    const signal = SignalInputSchema.parse(payload);
    if (signal.mode === "live") {
      const session = await getOptionalOperatorSession();
      if (!session) {
        return NextResponse.json(
          { error: "Operator sign-in is required before creating a live run." },
          { status: 401 }
        );
      }
    }
    const run = await createRun(signal);
    return NextResponse.json({ run }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Invalid signal payload."
      },
      { status: 400 }
    );
  }
}
