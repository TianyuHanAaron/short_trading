import { hasDatabase } from "@mvp/config";
import { PrismaClient } from "./generated/prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var __mvpPrismaClient: PrismaClient | undefined;
}

export function getPrismaClient(): PrismaClient {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured.");
  }

  if (!globalThis.__mvpPrismaClient) {
    globalThis.__mvpPrismaClient = new PrismaClient();
  }

  return globalThis.__mvpPrismaClient;
}
