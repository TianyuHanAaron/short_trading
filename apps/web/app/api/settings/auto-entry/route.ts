import { NextRequest, NextResponse } from "next/server";
import {
  getAutoEntryPolicyRecord,
  resetAutoEntryPolicy,
  updateAutoEntryPolicy
} from "@mvp/config";
import { getOptionalOperatorSession } from "../../../../lib/operator-auth";

async function requireSignedOperator() {
  const session = await getOptionalOperatorSession();
  if (!session) {
    return null;
  }
  return session;
}

export async function GET() {
  const session = await requireSignedOperator();
  if (!session) {
    return NextResponse.json({ error: "Operator sign-in is required." }, { status: 401 });
  }

  const record = await getAutoEntryPolicyRecord();
  return NextResponse.json({ record });
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireSignedOperator();
    if (!session) {
      return NextResponse.json({ error: "Operator sign-in is required." }, { status: 401 });
    }

    const payload = await request.json();
    const record = await updateAutoEntryPolicy(payload, session.actorLabel);
    return NextResponse.json({ record });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Policy update failed."
      },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  try {
    const session = await requireSignedOperator();
    if (!session) {
      return NextResponse.json({ error: "Operator sign-in is required." }, { status: 401 });
    }

    const record = await resetAutoEntryPolicy();
    return NextResponse.json({ record });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Policy reset failed."
      },
      { status: 400 }
    );
  }
}
