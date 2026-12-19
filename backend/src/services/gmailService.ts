import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { GmailConnection } from "@prisma/client";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { logger } from "../utils/logger.js";

export const gmailSendScope = "https://www.googleapis.com/auth/gmail.send";
export const googleIdentityScopes = [
  "openid",
  "email",
  "profile"
];
export const gmailRequiredScopes = [gmailSendScope, ...googleIdentityScopes];

export function hasGmailConnectionScopes(scopes: string[]) {
  const hasIdentityScope = scopes.includes("openid")
    && (
      scopes.includes("email")
      || scopes.includes("https://www.googleapis.com/auth/userinfo.email")
    );
  return scopes.includes(gmailSendScope) && hasIdentityScope;
}

export class GmailConnectionError extends Error {
  constructor(message: string, readonly revoked = false, readonly retryable = false) {
    super(message);
    this.name = "GmailConnectionError";
  }
}

function encryptionKey() {
  if (!env.gmailTokenEncryptionKey) {
    throw new GmailConnectionError("Gmail is not configured. Set GMAIL_TOKEN_ENCRYPTION_KEY in the backend environment.");
  }
  return Buffer.from(env.gmailTokenEncryptionKey, "base64");
}

export function encryptToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return `${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptToken(encryptedToken: string) {
  const [ivText, tagText, ciphertextText] = encryptedToken.split(".");
  if (!ivText || !tagText || !ciphertextText) throw new GmailConnectionError("The stored Gmail credential is invalid.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(ivText, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextText, "base64url")),
    decipher.final()
  ]).toString("utf8");
}

export function oauthStateHash(state: string) {
  return createHash("sha256").update(state).digest("hex");
}

export function validateMimeHeaderValue(value: string, name: string) {
  if (/[\r\n]/.test(value)) {
    throw new GmailConnectionError(`The ${name} contains invalid MIME header characters.`);
  }
  return value;
}

export function gmailOAuthStateMatchesSession(
  stateRecord: {
    userId: string;
    workspaceId: string;
    sessionId: string;
    expiresAt: Date;
    consumedAt: Date | null;
  },
  session: { userId: string; workspaceId: string; sessionId: string },
  now = new Date()
) {
  return !stateRecord.consumedAt
    && stateRecord.expiresAt > now
    && stateRecord.userId === session.userId
    && stateRecord.workspaceId === session.workspaceId
    && stateRecord.sessionId === session.sessionId;
}

export function buildGmailAuthorizationUrl(state: string) {
  if (!env.googleClientId) throw new GmailConnectionError("Google OAuth is not configured.");
  const params = new URLSearchParams({
    client_id: env.googleClientId,
    redirect_uri: env.googleOAuthRedirectUrl,
    response_type: "code",
    scope: gmailRequiredScopes.join(" "),
    state,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true"
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

type GoogleTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

export async function exchangeGoogleAuthorizationCode(code: string, fetcher: typeof fetch = fetch) {
  if (!env.googleClientId || !env.googleClientSecret) {
    throw new GmailConnectionError("Google OAuth is not configured.");
  }
  const response = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.googleClientId,
      client_secret: env.googleClientSecret,
      redirect_uri: env.googleOAuthRedirectUrl,
      grant_type: "authorization_code"
    }),
    signal: AbortSignal.timeout(20_000)
  });
  const result = await response.json().catch(() => ({})) as GoogleTokenResponse;
  if (!response.ok || !result.access_token) {
    throw new GmailConnectionError(result.error_description || "Google rejected the Gmail authorization.");
  }
  return result;
}

export async function fetchGoogleAccount(
  accessToken: string,
  fetcher: typeof fetch = fetch
) {
  const response = await fetcher("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20_000)
  });
  const result = await response.json().catch(() => ({})) as {
    id?: string;
    email?: string;
  };
  if (!response.ok || !result.id || !result.email) {
    throw new GmailConnectionError("Could not verify the authorized Google account.");
  }
  return result;
}

async function revokeStoredConnection(workspaceId: string) {
  await prisma.gmailConnection.updateMany({
    where: { workspaceId, status: "CONNECTED" },
    data: { status: "REVOKED", revokedAt: new Date(), encryptedAccessToken: "", encryptedRefreshToken: null }
  });
}

export async function getGmailAccessToken(
  connection: GmailConnection,
  fetcher: typeof fetch = fetch
) {
  if (connection.status !== "CONNECTED") {
    throw new GmailConnectionError("Gmail is disconnected or its permission was revoked.", true);
  }
  const now = Date.now();
  if (
    connection.accessTokenExpiresAt
    && connection.accessTokenExpiresAt.getTime() > now + 2 * 60 * 1000
  ) {
    return decryptToken(connection.encryptedAccessToken);
  }
  if (!connection.encryptedRefreshToken) {
    throw new GmailConnectionError("Gmail needs to be connected again because no refresh permission is available.", true);
  }

  let refreshToken: string;
  try {
    refreshToken = decryptToken(connection.encryptedRefreshToken);
  } catch (error) {
    await revokeStoredConnection(connection.workspaceId);
    throw new GmailConnectionError("The saved Gmail permission could not be decrypted.", true);
  }
  if (!env.googleClientId || !env.googleClientSecret) {
    throw new GmailConnectionError("Google OAuth is not configured.");
  }
  let response: Response;
  try {
    response = await fetcher("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.googleClientId,
        client_secret: env.googleClientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token"
      }),
      signal: AbortSignal.timeout(20_000)
    });
  } catch (error) {
    logger.error("gmail_token_refresh_request_failed", { error: error instanceof Error ? error.message : String(error) });
    throw new GmailConnectionError("Could not confirm Gmail permission. Try again without starting a new send.");
  }

  const result = await response.json().catch(() => ({})) as GoogleTokenResponse;
  if (!response.ok || !result.access_token) {
    if (result.error === "invalid_grant") await revokeStoredConnection(connection.workspaceId);
    throw new GmailConnectionError(
      result.error === "invalid_grant"
        ? "Gmail permission was revoked. Reconnect Gmail before sending."
        : "Could not refresh Gmail permission.",
      result.error === "invalid_grant"
    );
  }
  const expiresAt = new Date(Date.now() + Math.max(1, result.expires_in ?? 3600) * 1000);
  const refreshed = await prisma.gmailConnection.updateMany({
    where: { id: connection.id, status: "CONNECTED", ownerId: connection.ownerId },
    data: {
      encryptedAccessToken: encryptToken(result.access_token),
      accessTokenExpiresAt: expiresAt,
      ...(result.refresh_token ? { encryptedRefreshToken: encryptToken(result.refresh_token) } : {})
    }
  });
  if (refreshed.count !== 1) {
    throw new GmailConnectionError("Gmail was reconnected or disconnected while permission was refreshing.", true);
  }
  return result.access_token;
}

export function buildMimeMessage(input: {
  from: string;
  to: string;
  subject: string;
  text: string;
  filename: string;
  pdf: Buffer;
}) {
  validateMimeHeaderValue(input.from, "sender address");
  validateMimeHeaderValue(input.to, "recipient address");
  validateMimeHeaderValue(input.subject, "subject");
  validateMimeHeaderValue(input.filename, "attachment filename");
  const boundary = `invoiceflow_${randomBytes(12).toString("hex")}`;
  const encodedPdf = input.pdf.toString("base64").replace(/.{76}/g, "$&\r\n").replace(/\r\n$/, "");
  return [
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Subject: ${input.subject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary=\"${boundary}\"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 7bit",
    "",
    input.text,
    "",
    `--${boundary}`,
    "Content-Type: application/pdf; name=\"" + input.filename + "\"",
    "Content-Disposition: attachment; filename=\"" + input.filename + "\"",
    "Content-Transfer-Encoding: base64",
    "",
    encodedPdf,
    `--${boundary}--`,
    ""
  ].join("\r\n");
}

export async function deliverGmailMessage(
  accessToken: string,
  rawMime: string,
  fetcher: typeof fetch = fetch
) {
  let response: Response;
  try {
    response = await fetcher("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ raw: Buffer.from(rawMime, "utf8").toString("base64url") }),
      signal: AbortSignal.timeout(20_000)
    });
  } catch (error) {
    logger.error("gmail_send_request_failed", { error: error instanceof Error ? error.message : String(error) });
    throw new GmailConnectionError("Could not confirm the Gmail API response. The same send key is being preserved.", false, true);
  }

  const result = await response.json().catch(() => ({})) as { id?: string; error?: { message?: string; status?: string } };
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new GmailConnectionError(
        result.error?.message || "Gmail rejected the sender or permission.",
        response.status === 401,
        false
      );
    }
    throw new GmailConnectionError(
      result.error?.message || "Gmail could not accept the invoice.",
      false,
      response.status === 429 || response.status >= 500
    );
  }
  if (!result.id) {
    throw new GmailConnectionError("Gmail returned no message ID. The outcome is uncertain.", false, true);
  }
  return result.id;
}
