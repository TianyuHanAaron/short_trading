import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { appConfig, hasOperatorAuth } from "@mvp/config";

const SESSION_COOKIE_NAME = "mvp_operator_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 12;

export type OperatorSession = {
  actorId: string;
  actorLabel: string;
  expiresAt: string;
};

function assertOperatorAuthConfigured() {
  if (!hasOperatorAuth()) {
    throw new Error("Operator auth is not configured. Set OPERATOR_PASSWORD and SESSION_SECRET.");
  }
}

function sign(value: string): string {
  return createHmac("sha256", appConfig.sessionSecret).update(value).digest("base64url");
}

function encodeSession(session: OperatorSession): string {
  const payload = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  const signature = sign(payload);
  return `${payload}.${signature}`;
}

function decodeSession(token: string): OperatorSession | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) {
    return null;
  }

  const expected = sign(payload);
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);

  if (
    signatureBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    return null;
  }

  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as OperatorSession;
    if (!session.expiresAt || new Date(session.expiresAt).getTime() <= Date.now()) {
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function createOperatorSession(email: string): OperatorSession {
  return {
    actorId: email,
    actorLabel: email,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString()
  };
}

export function createOperatorSessionToken(email: string): string {
  assertOperatorAuthConfigured();
  return encodeSession(createOperatorSession(email));
}

export async function getOptionalOperatorSession(): Promise<OperatorSession | null> {
  if (!hasOperatorAuth()) {
    return null;
  }

  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }

  return decodeSession(token);
}

export async function requireOperatorSession(nextPath: string): Promise<OperatorSession> {
  const session = await getOptionalOperatorSession();
  if (!session) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }
  return session;
}

export function getSessionCookieName() {
  return SESSION_COOKIE_NAME;
}

export function validateOperatorCredentials(email: string, password: string) {
  assertOperatorAuthConfigured();
  return email === appConfig.operatorEmail && password === appConfig.operatorPassword;
}
