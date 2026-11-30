import { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { type AuthTokenPayload, verifyAuthToken } from "../utils/auth.js";
import { prisma } from "../lib/prisma.js";

export interface AuthedRequest extends Request {
  auth?: {
    userId: string;
    workspaceId: string;
    email: string;
    sessionId: string;
  };
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = req.cookies?.[env.cookieName];
  if (!token) {
    return res.status(401).json({ message: "Authentication required" });
  }

  let claims: AuthTokenPayload;
  try {
    claims = verifyAuthToken(token);
  } catch {
    return res.status(401).json({ message: "Invalid or expired session" });
  }

  const session = await prisma.authSession.findUnique({
    where: { id: claims.sessionId },
    select: { userId: true, expiresAt: true, revokedAt: true }
  });
  if (
    !session
    || session.userId !== claims.userId
    || session.revokedAt
    || session.expiresAt <= new Date()
  ) {
    return res.status(401).json({ message: "Invalid or expired session" });
  }

  req.auth = claims;
  return next();
}
