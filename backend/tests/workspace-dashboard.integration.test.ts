import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { hashPassword } from "../src/utils/auth.js";
import { encryptToken } from "../src/services/gmailService.js";

async function getTestCsrf(baseUrl: string) {
  const response = await fetch(`${baseUrl}/api/auth/csrf`);
  const csrfCookie = response.headers.get("set-cookie")?.split(";")[0];
  const body = await response.json() as { csrfToken: string };
  if (!csrfCookie) throw new Error("CSRF test cookie was not set.");
  return { csrfCookie, csrfToken: body.csrfToken };
}

function stateHeaders(
  csrf: { csrfCookie: string; csrfToken: string },
  authCookie?: string,
  extra: Record<string, string> = {}
) {
  return {
    ...(authCookie || csrf.csrfCookie
      ? { cookie: authCookie ? `${authCookie}; ${csrf.csrfCookie}` : csrf.csrfCookie }
      : {}),
    "X-CSRF-Token": csrf.csrfToken,
    ...extra
  };
}

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const applicationDatabaseUrl = process.env.DATABASE_URL;

function assertLocalTestDatabase(value: string | undefined, variable: string) {
  if (!value) throw new Error(`${variable} must point to the dedicated invoiceflow_constraint_test database.`);
  const parsed = new URL(value);
  const databaseName = decodeURIComponent(parsed.pathname.slice(1));
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (databaseName !== "invoiceflow_constraint_test") {
    throw new Error(`${variable} must use the dedicated invoiceflow_constraint_test database.`);
  }
  if (!["localhost", "127.0.0.1", "::1"].includes(hostname)) {
    throw new Error(`${variable} must use a local PostgreSQL server.`);
  }
}

assertLocalTestDatabase(testDatabaseUrl, "TEST_DATABASE_URL");
assertLocalTestDatabase(applicationDatabaseUrl, "DATABASE_URL");
if (testDatabaseUrl !== applicationDatabaseUrl) {
  throw new Error("DATABASE_URL and TEST_DATABASE_URL must point to the same dedicated local test database.");
}

let server: Server | undefined;
let baseUrl = "";
const createdUserIds: string[] = [];

after(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => error ? reject(error) : resolve());
    });
  }
  if (createdUserIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await prisma.$disconnect();
});

test("workspace login, switching, creation, and dashboard data remain owner-scoped", async () => {
  const suffix = randomUUID();
  const email = `owner-${suffix}@example.test`;
  const outsiderEmail = `outsider-${suffix}@example.test`;
  const password = "integration-test-password";
  const passwordHash = await hashPassword(password);

  const plan = await prisma.plan.upsert({
    where: { key: "FREE" },
    update: {},
    create: {
      key: "FREE",
      name: "Free",
      description: "Test plan",
      priceCents: 0,
      currency: "usd",
      interval: "month",
      invoiceLimit: 5,
      features: {
        analytics: false,
        customBranding: false,
        multipleUsers: false,
        teamManagement: false,
        advancedAnalytics: false
      }
    }
  });
  const proPlan = await prisma.plan.upsert({
    where: { key: "PRO" },
    update: {},
    create: {
      key: "PRO",
      name: "Pro",
      description: "Test plan",
      priceCents: 1500,
      currency: "usd",
      interval: "month",
      invoiceLimit: null,
      features: {
        analytics: true,
        customBranding: true,
        multipleUsers: false,
        teamManagement: false,
        advancedAnalytics: false
      }
    }
  });

  const owner = await prisma.user.create({
    data: { name: "Workspace Owner", email, passwordHash }
  });
  createdUserIds.push(owner.id);
  const firstWorkspace = await prisma.workspace.create({
    data: { name: "First workspace", ownerId: owner.id }
  });
  const secondWorkspace = await prisma.workspace.create({
    data: { name: "Second workspace", ownerId: owner.id }
  });
  const outsider = await prisma.user.create({
    data: { name: "Other Owner", email: outsiderEmail, passwordHash }
  });
  createdUserIds.push(outsider.id);
  const outsiderWorkspace = await prisma.workspace.create({
    data: { name: "Private workspace", ownerId: outsider.id }
  });

  for (const workspace of [secondWorkspace, outsiderWorkspace]) {
    await prisma.subscription.create({
      data: { workspaceId: workspace.id, planId: plan.id, status: "ACTIVE" }
    });
  }
  await prisma.subscription.create({
    data: { workspaceId: firstWorkspace.id, planId: proPlan.id, status: "ACTIVE" }
  });

  const firstClient = await prisma.client.create({
    data: { workspaceId: firstWorkspace.id, name: "First client", email: `client-${suffix}@example.test` }
  });
  const secondClient = await prisma.client.create({
    data: { workspaceId: secondWorkspace.id, name: "Second client", email: `client-second-${suffix}@example.test` }
  });
  const now = new Date();
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10));

  await prisma.invoice.createMany({
    data: [
      {
        workspaceId: firstWorkspace.id,
        clientId: firstClient.id,
        number: `DRAFT-${suffix}`,
        amountCents: 700,
        currency: "usd",
        status: "DRAFT"
      },
      {
        workspaceId: firstWorkspace.id,
        clientId: firstClient.id,
        number: `PAID-${suffix}`,
        amountCents: 15000,
        currency: "usd",
        status: "PAID",
        paidAt: now
      },
      {
        workspaceId: firstWorkspace.id,
        clientId: firstClient.id,
        number: `SENT-${suffix}`,
        amountCents: 4000,
        currency: "usd",
        status: "SENT"
      },
      {
        workspaceId: firstWorkspace.id,
        clientId: firstClient.id,
        number: `OVERDUE-${suffix}`,
        amountCents: 2000,
        currency: "eur",
        status: "OVERDUE"
      },
      {
        workspaceId: firstWorkspace.id,
        clientId: firstClient.id,
        number: `LAST-MONTH-${suffix}`,
        amountCents: 5000,
        currency: "eur",
        status: "PAID",
        paidAt: lastMonth
      },
      {
        workspaceId: secondWorkspace.id,
        clientId: secondClient.id,
        number: `SECOND-PAID-${suffix}`,
        amountCents: 99000,
        currency: "usd",
        status: "PAID",
        paidAt: now
      }
    ]
  });

  const app = createApp();
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server!.once("listening", resolve);
    server!.once("error", reject);
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
  const csrf = await getTestCsrf(baseUrl);
  const loopbackKey = createHash("sha256").update("127.0.0.1").digest("hex");
  await prisma.rateLimitBucket.deleteMany({
    where: { scope: "auth:register", clientKey: loopbackKey }
  });

  const registration = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: stateHeaders(csrf, undefined, { "content-type": "application/json" }),
    body: JSON.stringify({
      name: "New Account",
      email: `new-account-${suffix}@example.test`,
      password,
      workspaceName: "First registered workspace"
    })
  });
  assert.equal(registration.status, 201);
  const registered = await registration.json() as {
    user: { id: string };
    workspace: { id: string; name: string };
    workspaces: { id: string }[];
  };
  createdUserIds.push(registered.user.id);
  assert.equal(registered.workspace.name, "First registered workspace");
  assert.equal(registered.workspaces.length, 1);
  const registeredSubscription = await prisma.subscription.findUnique({
    where: { workspaceId: registered.workspace.id }
  });
  assert.ok(registeredSubscription);

  const loginWithoutWorkspace = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: stateHeaders(csrf, undefined, { "content-type": "application/json" }),
    body: JSON.stringify({ email, password })
  });
  const selection = await loginWithoutWorkspace.json() as { workspaceSelectionRequired: boolean; workspaces: { id: string }[] };
  assert.equal(selection.workspaceSelectionRequired, true);
  assert.deepEqual(new Set(selection.workspaces.map(({ id }) => id)), new Set([firstWorkspace.id, secondWorkspace.id]));
  assert.match(loginWithoutWorkspace.headers.get("set-cookie") ?? "", /Expires=/i);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: stateHeaders(csrf, undefined, { "content-type": "application/json" }),
    body: JSON.stringify({ email, password, workspaceId: firstWorkspace.id })
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);

  const invalidCheckout = await fetch(`${baseUrl}/api/billing/checkout`, {
    method: "POST",
    headers: stateHeaders(csrf, cookie, { "content-type": "application/json" }),
    body: JSON.stringify({ planKey: "unknown" })
  });
  assert.equal(invalidCheckout.status, 400);
  const invalidCheckoutBody = await invalidCheckout.json() as { issues: { path: (string | number)[] }[] };
  assert.deepEqual(invalidCheckoutBody.issues[0]?.path, ["planKey"]);

  const invalidInvoice = await fetch(`${baseUrl}/api/invoices`, {
    method: "POST",
    headers: stateHeaders(csrf, cookie, { "content-type": "application/json" }),
    body: JSON.stringify({ clientId: firstClient.id, amountCents: 2_147_483_648, currency: "usd" })
  });
  assert.equal(invalidInvoice.status, 400);
  const invalidInvoiceBody = await invalidInvoice.json() as { issues: { path: (string | number)[] }[] };
  assert.deepEqual(invalidInvoiceBody.issues[0]?.path, ["amountCents"]);

  const invalidInvoiceCurrency = await fetch(`${baseUrl}/api/invoices`, {
    method: "POST",
    headers: stateHeaders(csrf, cookie, { "content-type": "application/json" }),
    body: JSON.stringify({ clientId: firstClient.id, amountCents: 5000, currency: "ZZZ" })
  });
  assert.equal(invalidInvoiceCurrency.status, 400);

  const invalidClient = await fetch(`${baseUrl}/api/clients`, {
    method: "POST",
    headers: stateHeaders(csrf, cookie, { "content-type": "application/json" }),
    body: JSON.stringify({ name: " ", email: "not-an-email" })
  });
  assert.equal(invalidClient.status, 400);

  const pagedClientsResponse = await fetch(
    `${baseUrl}/api/clients?page=1&pageSize=1&search=${encodeURIComponent("First client")}`,
    { headers: { cookie } }
  );
  assert.equal(pagedClientsResponse.status, 200);
  const pagedClients = await pagedClientsResponse.json() as {
    clients: { id: string }[];
    pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
  };
  assert.equal(pagedClients.clients.length, 1);
  assert.equal(pagedClients.clients[0]?.id, firstClient.id);
  assert.deepEqual(pagedClients.pagination, {
    page: 1,
    pageSize: 1,
    totalItems: 1,
    totalPages: 1,
    hasPreviousPage: false,
    hasNextPage: false
  });

  const pagedInvoicesResponse = await fetch(`${baseUrl}/api/invoices?page=2&pageSize=2`, { headers: { cookie } });
  assert.equal(pagedInvoicesResponse.status, 200);
  const pagedInvoices = await pagedInvoicesResponse.json() as {
    invoices: { workspaceId: string }[];
    stats: { totalInvoices: number; overdueInvoices: number };
    pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
  };
  assert.equal(pagedInvoices.invoices.length, 2);
  assert.ok(pagedInvoices.invoices.every(({ workspaceId }) => workspaceId === firstWorkspace.id));
  assert.deepEqual(pagedInvoices.stats, { totalInvoices: 5, overdueInvoices: 1 });
  assert.equal(pagedInvoices.pagination.page, 2);
  assert.equal(pagedInvoices.pagination.pageSize, 2);
  assert.equal(pagedInvoices.pagination.totalItems, 5);
  assert.equal(pagedInvoices.pagination.totalPages, 3);

  const firstDashboardResponse = await fetch(`${baseUrl}/api/dashboard`, { headers: { cookie } });
  assert.equal(firstDashboardResponse.status, 200);
  const firstDashboard = await firstDashboardResponse.json() as {
    currencies: string[];
    clientCount: number;
    summary: { currency: string; revenueReceivedCents: number; outstandingCents: number; invoicesIssued: number; overdueCount: number };
    monthlyRevenue: { month: string; revenueCents: number }[];
  };
  assert.deepEqual(firstDashboard.currencies, ["eur", "usd"]);
  assert.equal(firstDashboard.clientCount, 1);
  assert.equal(firstDashboard.summary.currency, "usd");
  assert.equal(firstDashboard.summary.revenueReceivedCents, 15000);
  assert.equal(firstDashboard.summary.outstandingCents, 4000);
  assert.equal(firstDashboard.summary.overdueCount, 1);
  assert.equal(firstDashboard.summary.invoicesIssued, 5);
  assert.equal(firstDashboard.monthlyRevenue.length, 12);
  assert.equal(firstDashboard.monthlyRevenue.at(-1)?.revenueCents, 15000);
  assert.equal(firstDashboard.monthlyRevenue[10]?.revenueCents, 0);

  const analyticsUsdResponse = await fetch(`${baseUrl}/api/analytics/summary`, { headers: { cookie } });
  assert.equal(analyticsUsdResponse.status, 200);
  const analyticsUsd = await analyticsUsdResponse.json() as {
    summary: { currency: string; totalRevenueCents: number; outstandingCents: number };
  };
  assert.equal(analyticsUsd.summary.currency, "usd");
  assert.equal(analyticsUsd.summary.totalRevenueCents, 15000);
  assert.equal(analyticsUsd.summary.outstandingCents, 4000);

  const exportResponse = await fetch(`${baseUrl}/api/analytics/export`, { headers: { cookie } });
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get("content-type") ?? "", /text\/csv/);
  const exportCsv = await exportResponse.text();
  assert.ok(exportCsv.startsWith("invoice_number,client,email,amount_cents,currency,status,issued_at\n"));
  assert.ok(exportCsv.includes(`DRAFT-${suffix}`));
  assert.ok(!exportCsv.includes(`SECOND-PAID-${suffix}`));

  const euroDashboardResponse = await fetch(`${baseUrl}/api/dashboard?currency=eur`, { headers: { cookie } });
  const euroDashboard = await euroDashboardResponse.json() as {
    summary: { currency: string; revenueReceivedCents: number; outstandingCents: number };
    monthlyRevenue: { month: string; revenueCents: number }[];
  };
  assert.equal(euroDashboard.summary.currency, "eur");
  assert.equal(euroDashboard.summary.outstandingCents, 2000);
  assert.equal(euroDashboard.summary.revenueReceivedCents, 0);
  assert.equal(euroDashboard.monthlyRevenue[10]?.revenueCents, 5000);

  const analyticsEurResponse = await fetch(`${baseUrl}/api/analytics/summary?currency=eur`, { headers: { cookie } });
  const analyticsEur = await analyticsEurResponse.json() as {
    summary: { currency: string; totalRevenueCents: number; outstandingCents: number };
  };
  assert.equal(analyticsEur.summary.totalRevenueCents, 5000);
  assert.equal(analyticsEur.summary.outstandingCents, 2000);

  const sentInvoice = await prisma.invoice.findUnique({
    where: { workspaceId_number: { workspaceId: firstWorkspace.id, number: `SENT-${suffix}` } }
  });
  assert.ok(sentInvoice);
  const markPaidUrl = `${baseUrl}/api/invoices/${sentInvoice.id}/mark-paid`;
  const markedPaidResponse = await fetch(markPaidUrl, { method: "POST", headers: stateHeaders(csrf, cookie) });
  assert.equal(markedPaidResponse.status, 200);
  const markedPaid = await markedPaidResponse.json() as { invoice: { status: string; paidAt: string | null } };
  assert.equal(markedPaid.invoice.status, "PAID");
  assert.ok(markedPaid.invoice.paidAt);

  const markedPaidAgainResponse = await fetch(markPaidUrl, { method: "POST", headers: stateHeaders(csrf, cookie) });
  const markedPaidAgain = await markedPaidAgainResponse.json() as { invoice: { paidAt: string | null } };
  assert.equal(markedPaidAgain.invoice.paidAt, markedPaid.invoice.paidAt);

  const updatedDashboardResponse = await fetch(`${baseUrl}/api/dashboard`, { headers: { cookie } });
  const updatedDashboard = await updatedDashboardResponse.json() as {
    summary: { revenueReceivedCents: number; outstandingCents: number };
    monthlyRevenue: { month: string; revenueCents: number }[];
  };
  assert.equal(updatedDashboard.summary.revenueReceivedCents, 19000);
  assert.equal(updatedDashboard.summary.outstandingCents, 0);
  assert.equal(updatedDashboard.monthlyRevenue.at(-1)?.revenueCents, 19000);

  const draftInvoice = await prisma.invoice.findUnique({
    where: { workspaceId_number: { workspaceId: firstWorkspace.id, number: `DRAFT-${suffix}` } }
  });
  assert.ok(draftInvoice);
  const dueDateUpdate = await fetch(`${baseUrl}/api/invoices/${draftInvoice.id}`, {
    method: "PATCH",
    headers: stateHeaders(csrf, cookie, { "content-type": "application/json" }),
    body: JSON.stringify({ dueDate: "2030-04-15" })
  });
  assert.equal(dueDateUpdate.status, 200);
  const updatedDueDate = await dueDateUpdate.json() as { invoice: { dueDate: string | null } };
  assert.equal(updatedDueDate.invoice.dueDate?.slice(0, 10), "2030-04-15");

  const invalidDueDate = await fetch(`${baseUrl}/api/invoices/${draftInvoice.id}`, {
    method: "PATCH",
    headers: stateHeaders(csrf, cookie, { "content-type": "application/json" }),
    body: JSON.stringify({ dueDate: "2030-02-30" })
  });
  assert.equal(invalidDueDate.status, 400);

  const pdfResponse = await fetch(`${baseUrl}/api/invoices/${draftInvoice.id}/pdf`, {
    method: "POST",
    headers: stateHeaders(csrf, cookie)
  });
  assert.equal(pdfResponse.status, 200);
  assert.match(pdfResponse.headers.get("content-type") ?? "", /application\/pdf/);
  assert.match(pdfResponse.headers.get("content-disposition") ?? "", /\.pdf/);
  const pdfBytes = Buffer.from(await pdfResponse.arrayBuffer());
  assert.equal(pdfBytes.subarray(0, 5).toString(), "%PDF-");

  const draftMarkPaidResponse = await fetch(`${baseUrl}/api/invoices/${draftInvoice.id}/mark-paid`, {
    method: "POST",
    headers: stateHeaders(csrf, cookie)
  });
  assert.equal(draftMarkPaidResponse.status, 409);

  const paidDueDateUpdate = await fetch(`${baseUrl}/api/invoices/${sentInvoice.id}`, {
    method: "PATCH",
    headers: stateHeaders(csrf, cookie, { "content-type": "application/json" }),
    body: JSON.stringify({ dueDate: "2030-04-15" })
  });
  assert.equal(paidDueDateUpdate.status, 409);

  const emailInvoice = await prisma.invoice.create({
    data: {
      workspaceId: firstWorkspace.id,
      clientId: firstClient.id,
      number: `EMAIL-${suffix}`,
      amountCents: 5000,
      currency: "usd"
    }
  });
  const originalFetch = globalThis.fetch;
  const originalEncryptionKey = env.gmailTokenEncryptionKey;
  let providerCalls = 0;
  env.gmailTokenEncryptionKey = Buffer.alloc(32, 7).toString("base64");
  await prisma.gmailConnection.upsert({
    where: { workspaceId: firstWorkspace.id },
    create: {
      workspaceId: firstWorkspace.id,
      ownerId: firstWorkspace.ownerId,
      googleAccountId: "google-test-account",
      email: "sender@example.test",
      encryptedAccessToken: encryptToken("test-access-token"),
      encryptedRefreshToken: encryptToken("test-refresh-token"),
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      scopes: "https://www.googleapis.com/auth/gmail.send",
      status: "CONNECTED"
    },
    update: {
      ownerId: firstWorkspace.ownerId,
      googleAccountId: "google-test-account",
      email: "sender@example.test",
      encryptedAccessToken: encryptToken("test-access-token"),
      encryptedRefreshToken: encryptToken("test-refresh-token"),
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      scopes: "https://www.googleapis.com/auth/gmail.send",
      status: "CONNECTED",
      revokedAt: null
    }
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") {
      providerCalls += 1;
      return new Response(JSON.stringify({ id: `gmail-message-${providerCalls}` }), { status: 200 });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const emailIdempotencyKey = randomUUID();
    const emailUrl = `${baseUrl}/api/invoices/${emailInvoice.id}/send`;
    const firstEmailResponse = await fetch(emailUrl, {
      method: "POST",
      headers: stateHeaders(csrf, cookie, { "Idempotency-Key": emailIdempotencyKey })
    });
    assert.equal(firstEmailResponse.status, 200);
    const firstEmail = await firstEmailResponse.json() as { deliveryStatus: string; providerMessageId: string };
    assert.equal(firstEmail.deliveryStatus, "ACCEPTED");
    assert.equal(firstEmail.providerMessageId, "gmail-message-1");
    assert.equal(providerCalls, 1);

    const savedDelivery = await prisma.invoiceEmailDeliveryAttempt.findUnique({
      where: { workspaceId_idempotencyKey: { workspaceId: firstWorkspace.id, idempotencyKey: emailIdempotencyKey } }
    });
    assert.equal(savedDelivery?.status, "ACCEPTED");
    assert.equal(savedDelivery?.providerMessageId, "gmail-message-1");

    await prisma.invoice.update({
      where: { id: emailInvoice.id },
      data: { status: "DRAFT", sentAt: null, pdfGeneratedAt: null }
    });
    const replayedEmailResponse = await fetch(emailUrl, {
      method: "POST",
      headers: stateHeaders(csrf, cookie, { "Idempotency-Key": emailIdempotencyKey })
    });
    assert.equal(replayedEmailResponse.status, 200);
    const replayedEmail = await replayedEmailResponse.json() as { invoice: { status: string }; providerMessageId: string };
    assert.equal(replayedEmail.invoice.status, "SENT");
    assert.equal(replayedEmail.providerMessageId, "gmail-message-1");
    assert.equal(providerCalls, 1);

    const intentionalGmailKey = randomUUID();
    const intentionalGmailResponse = await fetch(emailUrl, {
      method: "POST",
      headers: stateHeaders(csrf, cookie, { "Idempotency-Key": intentionalGmailKey })
    });
    assert.equal(intentionalGmailResponse.status, 200);
    assert.equal(providerCalls, 2);
    const intentionalGmail = await prisma.invoiceEmailDeliveryAttempt.findUnique({
      where: { workspaceId_idempotencyKey: { workspaceId: firstWorkspace.id, idempotencyKey: intentionalGmailKey } }
    });
    assert.equal(intentionalGmail?.providerMessageId, "gmail-message-2");

    const uncertainKey = randomUUID();
    await prisma.invoiceEmailDeliveryAttempt.create({
      data: {
        workspaceId: firstWorkspace.id,
        invoiceId: emailInvoice.id,
        activeInvoiceId: emailInvoice.id,
        idempotencyKey: uncertainKey,
        status: "UNCERTAIN",
        providerAttemptedAt: new Date(),
        errorMessage: "Simulated lost provider response"
      }
    });
    const blockedNewAttemptResponse = await fetch(emailUrl, {
      method: "POST",
      headers: stateHeaders(csrf, cookie, { "Idempotency-Key": randomUUID() })
    });
    assert.equal(blockedNewAttemptResponse.status, 409);
    const blockedAttempt = await blockedNewAttemptResponse.json() as { retryKey: string };
    assert.equal(blockedAttempt.retryKey, uncertainKey);
    assert.equal(providerCalls, 2);

    const recoveredAttemptResponse = await fetch(emailUrl, {
      method: "POST",
      headers: stateHeaders(csrf, cookie, { "Idempotency-Key": uncertainKey })
    });
    assert.equal(recoveredAttemptResponse.status, 409);
    const uncertainReplay = await recoveredAttemptResponse.json() as { reconciliationRequired?: boolean };
    assert.equal(uncertainReplay.reconciliationRequired, true);
    assert.equal(providerCalls, 2);

    const expiredKey = randomUUID();
    await prisma.invoiceEmailDeliveryAttempt.create({
      data: {
        workspaceId: firstWorkspace.id,
        invoiceId: emailInvoice.id,
        activeInvoiceId: null,
        idempotencyKey: expiredKey,
        status: "UNCERTAIN",
        providerAttemptedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        errorMessage: "Simulated expired provider idempotency window"
      }
    });
    const expiredRetryResponse = await fetch(emailUrl, {
      method: "POST",
      headers: stateHeaders(csrf, cookie, { "Idempotency-Key": expiredKey })
    });
    assert.equal(expiredRetryResponse.status, 409);
    const expiredReplay = await expiredRetryResponse.json() as { reconciliationRequired?: boolean };
    assert.equal(expiredReplay.reconciliationRequired, true);
    assert.equal(providerCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    env.gmailTokenEncryptionKey = originalEncryptionKey;
  }

  const secondWorkspaceInvoice = await prisma.invoice.findUnique({
    where: { workspaceId_number: { workspaceId: secondWorkspace.id, number: `SECOND-PAID-${suffix}` } }
  });
  assert.ok(secondWorkspaceInvoice);
  const crossWorkspacePaymentResponse = await fetch(`${baseUrl}/api/invoices/${secondWorkspaceInvoice.id}/mark-paid`, {
    method: "POST",
    headers: stateHeaders(csrf, cookie)
  });
  assert.equal(crossWorkspacePaymentResponse.status, 404);

  const invalidCurrency = await fetch(`${baseUrl}/api/dashboard?currency=gbp`, { headers: { cookie } });
  assert.equal(invalidCurrency.status, 400);

  const forbiddenSwitch = await fetch(`${baseUrl}/api/workspaces/${outsiderWorkspace.id}/select`, {
    method: "POST",
    headers: stateHeaders(csrf, cookie)
  });
  assert.equal(forbiddenSwitch.status, 404);

  const switchResponse = await fetch(`${baseUrl}/api/workspaces/${secondWorkspace.id}/select`, {
    method: "POST",
    headers: stateHeaders(csrf, cookie)
  });
  assert.equal(switchResponse.status, 200);
  const switchedCookie = switchResponse.headers.get("set-cookie")?.split(";")[0];
  assert.ok(switchedCookie);
  const secondDashboardResponse = await fetch(`${baseUrl}/api/dashboard`, { headers: { cookie: switchedCookie } });
  const secondDashboard = await secondDashboardResponse.json() as {
    summary: { revenueReceivedCents: number };
  };
  assert.equal(secondDashboard.summary.revenueReceivedCents, 99000);
  const gatedAnalytics = await fetch(`${baseUrl}/api/analytics/summary`, { headers: { cookie: switchedCookie } });
  assert.equal(gatedAnalytics.status, 403);

  const createWorkspaceResponse = await fetch(`${baseUrl}/api/workspaces`, {
    method: "POST",
    headers: stateHeaders(csrf, switchedCookie, { "content-type": "application/json" }),
    body: JSON.stringify({ name: "New workspace" })
  });
  assert.equal(createWorkspaceResponse.status, 201);
  const createdWorkspace = await createWorkspaceResponse.json() as { workspace: { id: string }; workspaces: { id: string }[] };
  assert.equal(createdWorkspace.workspaces.length, 3);
  const newWorkspace = await prisma.workspace.findUnique({
    where: { id: createdWorkspace.workspace.id },
    include: { subscription: true }
  });
  assert.ok(newWorkspace?.subscription);
  const createdCookie = createWorkspaceResponse.headers.get("set-cookie")?.split(";")[0];
  assert.ok(createdCookie);
  const emptyDashboardResponse = await fetch(`${baseUrl}/api/dashboard`, { headers: { cookie: createdCookie } });
  const emptyDashboard = await emptyDashboardResponse.json() as {
    currencies: string[];
    clientCount: number;
    recentInvoices: unknown[];
  };
  assert.deepEqual(emptyDashboard.currencies, []);
  assert.equal(emptyDashboard.clientCount, 0);
  assert.deepEqual(emptyDashboard.recentInvoices, []);

  const logoutResponse = await fetch(`${baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: stateHeaders(csrf, createdCookie)
  });
  assert.equal(logoutResponse.status, 200);
  const revokedSessionResponse = await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie: createdCookie } });
  assert.equal(revokedSessionResponse.status, 401);
  const otherSessionResponse = await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie: switchedCookie } });
  assert.equal(otherSessionResponse.status, 200);

});
