import { NextResponse } from "next/server";
import { getShortScanOverview, runShortScan } from "@mvp/screener";
import { getOptionalOperatorSession } from "../../../lib/operator-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getOptionalOperatorSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const overview = await getShortScanOverview();
  return NextResponse.json({ overview });
}

export async function POST() {
  const session = await getOptionalOperatorSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const scan = await runShortScan("manual");
  const overview = await getShortScanOverview();
  return NextResponse.json({ scan, overview });
}
