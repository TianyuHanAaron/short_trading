import { NextRequest, NextResponse } from "next/server";
import { appConfig } from "@mvp/config";
import {
  createOperatorSessionToken,
  getSessionCookieName,
  validateOperatorCredentials
} from "../../../../lib/operator-auth";

export async function POST(request: NextRequest) {
  try {
    const payload = (await request.json()) as {
      email?: string;
      password?: string;
      nextPath?: string;
    };

    const email = String(payload.email ?? "").trim().toLowerCase();
    const password = String(payload.password ?? "");
    const nextPath =
      typeof payload.nextPath === "string" && payload.nextPath.startsWith("/")
        ? payload.nextPath
        : "/";

    if (!validateOperatorCredentials(email, password)) {
      return NextResponse.json({ error: "Invalid operator credentials." }, { status: 401 });
    }

    const response = NextResponse.json({ ok: true, nextPath });
    response.cookies.set({
      name: getSessionCookieName(),
      value: createOperatorSessionToken(email || appConfig.operatorEmail),
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      expires: new Date(Date.now() + 1000 * 60 * 60 * 12)
    });

    return response;
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Login failed."
      },
      { status: 400 }
    );
  }
}
