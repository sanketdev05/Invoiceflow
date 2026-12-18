import { Router } from "express";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { env } from "../config/env.js";
import {
  buildGmailAuthorizationUrl,
  decryptToken,
  encryptToken,
  exchangeGoogleAuthorizationCode,
  fetchGoogleAccount,
  gmailOAuthStateMatchesSession,
  gmailSendScope,
  GmailConnectionError,
  oauthStateHash
} from "../services/gmailService.js";

const router = Router();

router.get("/connection", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const connection = await prisma.gmailConnection.findFirst({
    where: {
      workspaceId: req.auth!.workspaceId,
      ownerId: req.auth!.userId,
      status: "CONNECTED"
    },
    select: { email: true, status: true, scopes: true, lastUsedAt: true, updatedAt: true }
  });
  res.json({
    connected: !!connection,
    email: connection?.email ?? null,
    status: connection?.status ?? "DISCONNECTED",
    scopes: connection?.scopes.split(" ").filter(Boolean) ?? [],
    lastUsedAt: connection?.lastUsedAt ?? null
  });
}));

router.post("/connect", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const workspace = await prisma.workspace.findFirst({
    where: { id: req.auth!.workspaceId, ownerId: req.auth!.userId }
  });
  if (!workspace) return res.status(403).json({ message: "Only the workspace owner can connect Gmail." });
  if (!env.googleClientId || !env.googleClientSecret || !env.gmailTokenEncryptionKey) {
    return res.status(503).json({
      message: "Gmail OAuth is not configured. Set Google client credentials and GMAIL_TOKEN_ENCRYPTION_KEY in the backend environment."
    });
  }

  const state = randomUUID();
  await prisma.gmailOAuthState.create({
    data: {
      stateHash: oauthStateHash(state),
      userId: req.auth!.userId,
      workspaceId: workspace.id,
      sessionId: req.auth!.sessionId,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000)
    }
  });
  res.json({ authorizationUrl: buildGmailAuthorizationUrl(state) });
}));

router.get("/oauth/callback", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const oauthError = typeof req.query.error === "string" ? req.query.error : "";
  if (!state) {
    res.redirect(`${env.clientUrl}/settings?gmail=invalid`);
    return;
  }
  if (oauthError) {
    res.redirect(`${env.clientUrl}/settings?gmail=denied`);
    return;
  }
  if (!code) {
    res.redirect(`${env.clientUrl}/settings?gmail=invalid`);
    return;
  }

  const now = new Date();
  const stateRecord = await prisma.gmailOAuthState.findUnique({
    where: { stateHash: oauthStateHash(state) }
  });
  if (!stateRecord || !gmailOAuthStateMatchesSession(stateRecord, req.auth!, now)) {
    res.redirect(`${env.clientUrl}/settings?gmail=invalid`);
    return;
  }
  const workspace = await prisma.workspace.findFirst({
    where: { id: stateRecord.workspaceId, ownerId: stateRecord.userId }
  });
  if (!workspace) {
    res.redirect(`${env.clientUrl}/settings?gmail=invalid`);
    return;
  }
  const consumed = await prisma.gmailOAuthState.updateMany({
    where: {
      id: stateRecord.id,
      userId: req.auth!.userId,
      workspaceId: req.auth!.workspaceId,
      sessionId: req.auth!.sessionId,
      consumedAt: null,
      expiresAt: { gt: now }
    },
    data: { consumedAt: now }
  });
  if (consumed.count !== 1) {
    res.redirect(`${env.clientUrl}/settings?gmail=invalid`);
    return;
  }

  try {
    const tokens = await exchangeGoogleAuthorizationCode(code);
    const scopes = (tokens.scope ?? "").split(" ").filter(Boolean);
    if (!scopes.includes(gmailSendScope) || !scopes.includes("openid") || !scopes.includes("email")) {
      res.redirect(`${env.clientUrl}/settings?gmail=scope`);
      return;
    }
    if (!tokens.refresh_token) {
      res.redirect(`${env.clientUrl}/settings?gmail=refresh`);
      return;
    }
    const accessToken = tokens.access_token!;
    const refreshToken = tokens.refresh_token;
    const account = await fetchGoogleAccount(accessToken);
    const googleAccountId = account.id!;
    const googleEmail = account.email!;
    await prisma.gmailConnection.upsert({
      where: { workspaceId: stateRecord.workspaceId },
      create: {
        workspaceId: stateRecord.workspaceId,
        ownerId: stateRecord.userId,
        googleAccountId,
        email: googleEmail,
        encryptedAccessToken: encryptToken(accessToken),
        encryptedRefreshToken: encryptToken(refreshToken),
        accessTokenExpiresAt: new Date(Date.now() + Math.max(1, tokens.expires_in ?? 3600) * 1000),
        scopes: scopes.join(" "),
        status: "CONNECTED"
      },
      update: {
        ownerId: stateRecord.userId,
        googleAccountId,
        email: googleEmail,
        encryptedAccessToken: encryptToken(accessToken),
        encryptedRefreshToken: encryptToken(refreshToken),
        accessTokenExpiresAt: new Date(Date.now() + Math.max(1, tokens.expires_in ?? 3600) * 1000),
        scopes: scopes.join(" "),
        status: "CONNECTED",
        revokedAt: null
      }
    });
    res.redirect(`${env.clientUrl}/settings?gmail=connected`);
  } catch (error) {
    if (error instanceof GmailConnectionError) {
      res.redirect(`${env.clientUrl}/settings?gmail=error`);
    } else {
      res.redirect(`${env.clientUrl}/settings?gmail=error`);
    }
  }
}));

router.delete("/connection", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const workspace = await prisma.workspace.findFirst({
    where: { id: req.auth!.workspaceId, ownerId: req.auth!.userId }
  });
  if (!workspace) return res.status(403).json({ message: "Only the workspace owner can disconnect Gmail." });
  const connection = await prisma.gmailConnection.findFirst({
    where: { workspaceId: workspace.id, ownerId: req.auth!.userId }
  });
  if (connection?.encryptedRefreshToken) {
    try {
      const refreshToken = decryptToken(connection.encryptedRefreshToken);
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshToken }),
        signal: AbortSignal.timeout(20_000)
      });
    } catch {
      // The local credential is always removed; Google revocation is best-effort.
    }
  }
  await prisma.gmailConnection.deleteMany({ where: { workspaceId: workspace.id, ownerId: req.auth!.userId } });
  res.json({ connected: false, message: "Gmail disconnected." });
}));

export default router;
