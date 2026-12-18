import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { BillingProvider, NotificationType, SubscriptionStatus } from "@prisma/client";
import type { NormalizedBillingEvent } from "../src/billing/types.js";
import { prisma } from "../src/lib/prisma.js";
import { createInvoiceWithinEntitlementLimit } from "../src/routes/invoiceRoutes.js";
import {
  cancelPastDueSubscription,
  InvalidWebhookEventError,
  processNormalizedEvent,
  WebhookRecordsNotReadyError
} from "../src/services/subscriptionService.js";

function assertDedicatedTestDatabase(value: string | undefined, variable: string) {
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
  return parsed;
}

assertDedicatedTestDatabase(process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL");
assertDedicatedTestDatabase(process.env.DATABASE_URL, "DATABASE_URL");
if (process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) {
  throw new Error("DATABASE_URL and TEST_DATABASE_URL must point to the same dedicated local test database.");
}

const createdUserIds: string[] = [];
const webhookIds: string[] = [];

after(async () => {
  if (webhookIds.length) {
    await prisma.webhookEvent.deleteMany({
      where: { provider: BillingProvider.STRIPE, externalId: { in: webhookIds } }
    });
  }
  if (createdUserIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await prisma.$disconnect();
});

async function ensurePlans() {
  const free = await prisma.plan.upsert({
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
  const pro = await prisma.plan.upsert({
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
        customBranding: false,
        multipleUsers: false,
        teamManagement: false,
        advancedAnalytics: false
      }
    }
  });
  return { free, pro };
}

async function createBillingFixture(options: {
  status?: SubscriptionStatus;
  includeCustomer?: boolean;
  gracePeriodEndsAt?: Date | null;
  lastProviderEventAt?: Date | null;
} = {}) {
  const { pro } = await ensurePlans();
  const suffix = randomUUID().replace(/-/g, "");
  const user = await prisma.user.create({
    data: {
      email: `operations-${suffix}@example.test`,
      name: "Operations Test",
      passwordHash: "unused",
      workspaces: { create: { name: `Operations ${suffix}` } }
    },
    include: { workspaces: true }
  });
  createdUserIds.push(user.id);
  const workspace = user.workspaces[0];
  if (!workspace) throw new Error("Operations test workspace was not created.");

  const customerId = `cus_${suffix}`;
  const providerSubscriptionId = `sub_${suffix}`;
  const subscription = await prisma.subscription.create({
    data: {
      workspaceId: workspace.id,
      planId: pro.id,
      status: options.status ?? SubscriptionStatus.INCOMPLETE,
      provider: BillingProvider.STRIPE,
      providerSubscriptionId,
      gracePeriodEndsAt: options.gracePeriodEndsAt,
      lastProviderEventAt: options.lastProviderEventAt
    }
  });
  if (options.includeCustomer !== false) {
    await prisma.billingCustomer.create({
      data: {
        workspaceId: workspace.id,
        provider: BillingProvider.STRIPE,
        providerCustomerId: customerId
      }
    });
  }
  return { user, workspace, subscription, customerId, providerSubscriptionId };
}

function activeSubscriptionEvent(
  fixture: Awaited<ReturnType<typeof createBillingFixture>>,
  createdAt = new Date(Date.now() - 1_000)
): NormalizedBillingEvent {
  const id = `evt_${randomUUID().replace(/-/g, "")}`;
  webhookIds.push(id);
  return {
    id,
    type: "customer.subscription.updated",
    provider: BillingProvider.STRIPE,
    createdAt: createdAt.toISOString(),
    data: {
      customerId: fixture.customerId,
      subscriptionId: fixture.providerSubscriptionId,
      planKey: "PRO",
      workspaceId: fixture.workspace.id,
      status: SubscriptionStatus.ACTIVE,
      raw: {}
    }
  };
}

test("webhook retries after missing records and concurrent deliveries process once", async () => {
  const fixture = await createBillingFixture({ includeCustomer: false });
  const event = activeSubscriptionEvent(fixture);

  try {
    await assert.rejects(
      processNormalizedEvent(BillingProvider.STRIPE, event),
      WebhookRecordsNotReadyError
    );
    const failedEvent = await prisma.webhookEvent.findUnique({
      where: { provider_externalId: { provider: BillingProvider.STRIPE, externalId: event.id } }
    });
    assert.equal(await prisma.webhookEvent.count({
      where: { provider: BillingProvider.STRIPE, externalId: event.id }
    }), 1);
    assert.ok(failedEvent?.processingError);
    assert.equal(failedEvent?.processedAt, null);

    await prisma.billingCustomer.create({
      data: {
        workspaceId: fixture.workspace.id,
        provider: BillingProvider.STRIPE,
        providerCustomerId: fixture.customerId
      }
    });

    const results = await Promise.all([
      processNormalizedEvent(BillingProvider.STRIPE, event),
      processNormalizedEvent(BillingProvider.STRIPE, event)
    ]);
    assert.deepEqual(new Set(results.map(({ status }) => status)), new Set(["processed", "duplicate"]));
    assert.deepEqual(await processNormalizedEvent(BillingProvider.STRIPE, event), { status: "duplicate" });

    const savedEvent = await prisma.webhookEvent.findUnique({
      where: { provider_externalId: { provider: BillingProvider.STRIPE, externalId: event.id } }
    });
    assert.ok(savedEvent?.processedAt);
    assert.equal(await prisma.notification.count({
      where: { userId: fixture.user.id, type: NotificationType.SUBSCRIPTION_ACTIVE }
    }), 1);
  } finally {
    await prisma.user.delete({ where: { id: fixture.user.id } });
  }
});

test("payment recovery is serialized behind an already-running grace cancellation", async () => {
  const fixture = await createBillingFixture({
    status: SubscriptionStatus.PAST_DUE,
    gracePeriodEndsAt: new Date(Date.now() - 60_000),
    lastProviderEventAt: new Date(Date.now() - 120_000)
  });
  const event = activeSubscriptionEvent(fixture, new Date(Date.now() - 30_000));
  let releaseCancellation!: () => void;
  let markCancellationStarted!: () => void;
  const cancellationGate = new Promise<void>((resolve) => { releaseCancellation = resolve; });
  const cancellationStarted = new Promise<void>((resolve) => { markCancellationStarted = resolve; });
  let providerCalls = 0;

  try {
    const cancellation = cancelPastDueSubscription(
      fixture.workspace.id,
      fixture.subscription.id,
      fixture.providerSubscriptionId,
      async (subscriptionId) => {
        assert.equal(subscriptionId, fixture.providerSubscriptionId);
        providerCalls += 1;
        markCancellationStarted();
        await cancellationGate;
      }
    );
    await cancellationStarted;
    const recovery = processNormalizedEvent(BillingProvider.STRIPE, event);
    releaseCancellation();

    const [canceled, recoveryResult] = await Promise.all([cancellation, recovery]);
    assert.equal(canceled, true);
    assert.equal(recoveryResult.status, "processed");
    assert.equal(providerCalls, 1);

    const saved = await prisma.subscription.findUnique({
      where: { workspaceId: fixture.workspace.id },
      include: { plan: true }
    });
    assert.equal(saved?.status, SubscriptionStatus.CANCELED);
    assert.equal(saved?.plan.key, "FREE");
  } finally {
    releaseCancellation();
    await prisma.user.delete({ where: { id: fixture.user.id } });
  }
});

test("a recovered subscription is not canceled when the grace-period job runs afterward", async () => {
  const fixture = await createBillingFixture({
    status: SubscriptionStatus.PAST_DUE,
    gracePeriodEndsAt: new Date(Date.now() - 60_000),
    lastProviderEventAt: new Date(Date.now() - 120_000)
  });
  const event = activeSubscriptionEvent(fixture, new Date());
  let providerCalls = 0;

  try {
    assert.deepEqual(await processNormalizedEvent(BillingProvider.STRIPE, event), { status: "processed" });
    const canceled = await cancelPastDueSubscription(
      fixture.workspace.id,
      fixture.subscription.id,
      fixture.providerSubscriptionId,
      async () => { providerCalls += 1; }
    );

    assert.equal(canceled, false);
    assert.equal(providerCalls, 0);
    const saved = await prisma.subscription.findUnique({
      where: { workspaceId: fixture.workspace.id },
      include: { plan: true }
    });
    assert.equal(saved?.status, SubscriptionStatus.ACTIVE);
    assert.equal(saved?.plan.key, "PRO");
  } finally {
    await prisma.user.delete({ where: { id: fixture.user.id } });
  }
});

test("equal-timestamp events cannot restore a canceled subscription", async () => {
  const canceledAt = new Date();
  const fixture = await createBillingFixture({
    status: SubscriptionStatus.CANCELED,
    lastProviderEventAt: canceledAt
  });
  await prisma.subscription.update({
    where: { workspaceId: fixture.workspace.id },
    data: {
      status: SubscriptionStatus.CANCELED,
      canceledAt,
      lastProviderEventAt: canceledAt
    }
  });
  const event = activeSubscriptionEvent(fixture, canceledAt);

  try {
    assert.deepEqual(await processNormalizedEvent(BillingProvider.STRIPE, event), { status: "processed" });
    const saved = await prisma.subscription.findUnique({
      where: { workspaceId: fixture.workspace.id },
      include: { plan: true }
    });
    assert.equal(saved?.status, SubscriptionStatus.CANCELED);
  } finally {
    await prisma.user.delete({ where: { id: fixture.user.id } });
  }
});

test("checkout completion can replace a canceled subscription identity", async () => {
  const fixture = await createBillingFixture({
    status: SubscriptionStatus.CANCELED,
    lastProviderEventAt: new Date(Date.now() - 60_000)
  });
  await prisma.subscription.update({
    where: { workspaceId: fixture.workspace.id },
    data: {
      providerCheckoutId: "cs_replacement",
      providerSubscriptionId: "sub_previous",
      status: SubscriptionStatus.CANCELED
    }
  });
  const replacementId = `sub_replacement_${randomUUID()}`;
  const event: NormalizedBillingEvent = {
    id: `evt_${randomUUID().replace(/-/g, "")}`,
    type: "checkout.session.completed",
    provider: BillingProvider.STRIPE,
    createdAt: new Date().toISOString(),
    data: {
      customerId: fixture.customerId,
      subscriptionId: replacementId,
      checkoutId: "cs_replacement",
      planKey: "PRO",
      workspaceId: fixture.workspace.id,
      status: SubscriptionStatus.ACTIVE,
      raw: {}
    }
  };
  webhookIds.push(event.id);

  try {
    assert.deepEqual(await processNormalizedEvent(BillingProvider.STRIPE, event), { status: "processed" });
    const saved = await prisma.subscription.findUnique({
      where: { workspaceId: fixture.workspace.id },
      include: { plan: true }
    });
    assert.equal(saved?.status, SubscriptionStatus.ACTIVE);
    assert.equal(saved?.providerSubscriptionId, replacementId);
    assert.equal(saved?.plan.key, "PRO");
  } finally {
    await prisma.user.delete({ where: { id: fixture.user.id } });
  }
});

test("replacement subscription events must not use an old subscription identity", async () => {
  const fixture = await createBillingFixture({ status: SubscriptionStatus.ACTIVE });
  const event = activeSubscriptionEvent(fixture);
  event.data.subscriptionId = `sub_replacement_${randomUUID()}`;

  try {
    await assert.rejects(
      processNormalizedEvent(BillingProvider.STRIPE, event),
      InvalidWebhookEventError
    );
  } finally {
    await prisma.user.delete({ where: { id: fixture.user.id } });
  }
});

test("repeated invoice creation with the same key returns one invoice", async () => {
  const fixture = await createBillingFixture({ status: SubscriptionStatus.ACTIVE });
  const client = await prisma.client.create({
    data: {
      workspaceId: fixture.workspace.id,
      name: "Invoice idempotency test",
      email: `invoice-idempotency-${randomUUID()}@example.test`
    }
  });
  const creationKey = randomUUID();
  const input = {
    clientId: client.id,
    amountCents: 2500,
    currency: "usd"
  };

  try {
    const results = await Promise.all([
      createInvoiceWithinEntitlementLimit(fixture.workspace.id, input, creationKey),
      createInvoiceWithinEntitlementLimit(fixture.workspace.id, input, creationKey)
    ]);
    const invoiceIds = results
      .filter((result) => result.kind === "created" || result.kind === "existing")
      .map((result) => result.invoice.id);
    assert.equal(new Set(invoiceIds).size, 1);
    assert.equal(await prisma.invoice.count({ where: { workspaceId: fixture.workspace.id } }), 1);
  } finally {
    await prisma.user.delete({ where: { id: fixture.user.id } });
  }
});

test("invoice creation enforces the Free plan limit under concurrent requests", async () => {
  const fixture = await createBillingFixture({ status: SubscriptionStatus.ACTIVE });
  const { free } = await ensurePlans();
  const client = await prisma.client.create({
    data: {
      workspaceId: fixture.workspace.id,
      name: "Invoice limit test",
      email: `invoice-limit-${randomUUID()}@example.test`
    }
  });
  await prisma.subscription.update({
    where: { workspaceId: fixture.workspace.id },
    data: { planId: free.id }
  });
  await prisma.invoice.createMany({
    data: Array.from({ length: 4 }, (_, index) => ({
      workspaceId: fixture.workspace.id,
      clientId: client.id,
      number: `EXISTING-${index}-${randomUUID()}`,
      amountCents: 1000
    }))
  });

  try {
    const attempts = await Promise.all(
      Array.from({ length: 3 }, () => createInvoiceWithinEntitlementLimit(fixture.workspace.id, {
        clientId: client.id,
        amountCents: 1000,
        currency: "usd"
      }))
    );
    assert.equal(attempts.filter(({ kind }) => kind === "created").length, 1);
    assert.equal(attempts.filter(({ kind }) => kind === "limited").length, 2);
    assert.equal(await prisma.invoice.count({ where: { workspaceId: fixture.workspace.id } }), 5);
  } finally {
    await prisma.user.delete({ where: { id: fixture.user.id } });
  }
});

test("invoice creation ignores previous calendar-month invoices for the Free plan", async () => {
  const fixture = await createBillingFixture({ status: SubscriptionStatus.ACTIVE });
  const { free } = await ensurePlans();
  const client = await prisma.client.create({
    data: {
      workspaceId: fixture.workspace.id,
      name: "Monthly invoice limit test",
      email: `monthly-invoice-limit-${randomUUID()}@example.test`
    }
  });
  const previousMonth = new Date();
  previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1);
  await prisma.subscription.update({
    where: { workspaceId: fixture.workspace.id },
    data: { planId: free.id, currentPeriodStart: previousMonth, currentPeriodEnd: new Date() }
  });
  await prisma.invoice.createMany({
    data: Array.from({ length: 5 }, (_, index) => ({
      workspaceId: fixture.workspace.id,
      clientId: client.id,
      number: `OLD-${index}-${randomUUID()}`,
      amountCents: 1000,
      issuedAt: previousMonth
    }))
  });

  try {
    const attempts = await Promise.all(
      Array.from({ length: 3 }, () => createInvoiceWithinEntitlementLimit(fixture.workspace.id, {
        clientId: client.id,
        amountCents: 1000,
        currency: "usd"
      }))
    );
    assert.equal(attempts.filter(({ kind }) => kind === "created").length, 3);
    assert.equal(attempts.filter(({ kind }) => kind === "limited").length, 0);
  } finally {
    await prisma.user.delete({ where: { id: fixture.user.id } });
  }
});
