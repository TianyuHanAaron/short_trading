import { NextResponse } from "next/server";
import { getObservabilityOverview } from "@mvp/telemetry";
import { getOptionalOperatorSession } from "../../../../lib/operator-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getOptionalOperatorSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const overview = await getObservabilityOverview();
  return NextResponse.json({ overview });
}
