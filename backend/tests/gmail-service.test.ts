import assert from "node:assert/strict";
import { test } from "node:test";
import { env } from "../src/config/env.js";
import {
  buildGmailAuthorizationUrl,
  decryptToken,
  deliverGmailMessage,
  encryptToken,
  gmailOAuthStateMatchesSession,
  gmailRequiredScopes,
  GmailConnectionError,
  gmailSendScope,
  hasGmailConnectionScopes,
  oauthStateHash,
  validateMimeHeaderValue
} from "../src/services/gmailService.js";

test("Gmail OAuth request contains send and identity scopes", () => {
  const originalClientId = env.googleClientId;
  env.googleClientId = "test-google-client";
  const url = new URL(buildGmailAuthorizationUrl("test-state"));
  assert.equal(url.searchParams.get("scope"), gmailRequiredScopes.join(" "));
  assert.ok(gmailRequiredScopes.includes(gmailSendScope));
  assert.ok(gmailRequiredScopes.includes("openid"));
  assert.ok(gmailRequiredScopes.includes("email"));
  assert.equal(url.searchParams.get("state"), "test-state");
  assert.equal(url.searchParams.get("access_type"), "offline");
  env.googleClientId = originalClientId;
});

test("Gmail OAuth accepts Google's full identity email scope", () => {
  assert.equal(hasGmailConnectionScopes([
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    gmailSendScope
  ]), true);
  assert.equal(hasGmailConnectionScopes([
    "openid",
    "https://www.googleapis.com/auth/userinfo.email"
  ]), false);
});

test("MIME header values reject CR and LF injection", () => {
  assert.throws(
    () => validateMimeHeaderValue("sender@example.test\r\nBcc: attacker@example.test", "sender address"),
    GmailConnectionError
  );
  assert.throws(
    () => validateMimeHeaderValue("safe\nInjected", "subject"),
    GmailConnectionError
  );
  assert.equal(validateMimeHeaderValue("sender@example.test", "sender address"), "sender@example.test");
});

test("Gmail OAuth state and tokens use one-way or encrypted storage", () => {
  const originalKey = env.gmailTokenEncryptionKey;
  env.gmailTokenEncryptionKey = Buffer.alloc(32, 5).toString("base64");
  const encrypted = encryptToken("refresh-secret");
  assert.notEqual(encrypted, "refresh-secret");
  assert.equal(decryptToken(encrypted), "refresh-secret");
  assert.equal(oauthStateHash("state-a").length, 64);
  assert.notEqual(oauthStateHash("state-a"), "state-a");
  env.gmailTokenEncryptionKey = originalKey;
});

test("Gmail OAuth state is bound to the initiating session and workspace", () => {
  const now = new Date("2026-12-18T22:00:00.000Z");
  const state = {
    userId: "user-1",
    workspaceId: "workspace-1",
    sessionId: "session-1",
    expiresAt: new Date("2026-12-18T22:10:00.000Z"),
    consumedAt: null
  };
  const matchingSession = {
    userId: "user-1",
    workspaceId: "workspace-1",
    sessionId: "session-1"
  };

  assert.equal(gmailOAuthStateMatchesSession(state, matchingSession, now), true);
  assert.equal(gmailOAuthStateMatchesSession(state, { ...matchingSession, userId: "user-2" }, now), false);
  assert.equal(gmailOAuthStateMatchesSession(state, { ...matchingSession, workspaceId: "workspace-2" }, now), false);
  assert.equal(gmailOAuthStateMatchesSession(state, { ...matchingSession, sessionId: "session-2" }, now), false);
  assert.equal(gmailOAuthStateMatchesSession({ ...state, consumedAt: now }, matchingSession, now), false);
  assert.equal(gmailOAuthStateMatchesSession({ ...state, expiresAt: now }, matchingSession, now), false);
});

test("Gmail send distinguishes revoked, rejected, and uncertain responses", async () => {
  const mime = "From: sender@example.test\r\nTo: client@example.test\r\nSubject: Test\r\n";
  await assert.rejects(
    deliverGmailMessage("token", mime, async () => new Response(
      JSON.stringify({ error: { message: "Invalid credentials" } }),
      { status: 401 }
    )),
    (error: Error) => error instanceof GmailConnectionError && error.revoked
  );
  await assert.rejects(
    deliverGmailMessage("token", mime, async () => new Response(
      JSON.stringify({ error: { message: "Insufficient permission" } }),
      { status: 403 }
    )),
    (error: Error) => error instanceof GmailConnectionError && !error.retryable
  );
  await assert.rejects(
    deliverGmailMessage("token", mime, async () => new Response("unavailable", { status: 503 })),
    (error: Error) => error instanceof GmailConnectionError && error.retryable
  );
});
