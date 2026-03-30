import { NextResponse } from "next/server";
import { listRuns } from "@mvp/db";

export async function GET() {
  const runs = await listRuns();
  return NextResponse.json({ runs });
}

