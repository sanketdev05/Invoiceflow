import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt, { type SignOptions } from "jsonwebtoken";
import { Response } from "express";
import { Prisma } from "@prisma/client";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";

export const authSessionDurationMs = 7 * 24 * 60 * 60 * 1000;

type AuthSessionStore = Pick<Prisma.TransactionClient, "authSession">;

export interface AuthTokenPayload {
  userId: string;
  workspaceId: string;
  email: string;
  sessionId: string;
}

export async function createAuthSessionRecord(
  userId: string,
  database: AuthSessionStore = prisma
) {
  const now = new Date();
  const sessionId = randomUUID();
  const expiresAt = new Date(now.getTime() + authSessionDurationMs);
  await database.authSession.deleteMany({ where: { userId, expiresAt: { lte: now } } });
  await database.authSession.create({ data: { id: sessionId, userId, expiresAt } });
  return { sessionId, expiresAt };
}

export async function revokeAuthSession(sessionId: string, userId: string) {
  await prisma.authSession.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() }
  });
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function passwordBytes(password: string) {
  return Buffer.byteLength(password, "utf8");
}

export function signAuthToken(payload: AuthTokenPayload): string {
  const expiresIn = env.jwtExpiresIn as SignOptions["expiresIn"];
  return jwt.sign(payload, env.jwtSecret, { expiresIn });
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  const claims = jwt.verify(token, env.jwtSecret);
  if (
    typeof claims !== "object"
    || claims === null
    || typeof claims.userId !== "string"
    || typeof claims.workspaceId !== "string"
    || typeof claims.email !== "string"
    || typeof claims.sessionId !== "string"
  ) {
    throw new Error("Invalid auth token claims.");
  }
  return {
    userId: claims.userId,
    workspaceId: claims.workspaceId,
    email: claims.email,
    sessionId: claims.sessionId
  };
}

export function shouldUseSecureCookie(nodeEnv: string) {
  return nodeEnv === "production" || nodeEnv === "staging";
}

export function setAuthCookie(res: Response, token: string) {
  res.cookie(env.cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(env.nodeEnv),
    maxAge: authSessionDurationMs
  });
}

export function clearAuthCookie(res: Response) {
  res.clearCookie(env.cookieName, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(env.nodeEnv)
  });
}
