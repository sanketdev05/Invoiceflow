import { BillingProvider, NotificationType, Prisma, SubscriptionStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { getBillingProvider, getMockBillingProvider, NormalizedBillingEvent } from "../billing/index.js";
import { createNotification } from "./notificationService.js";

export async function ensureWorkspaceSubscription(workspaceId: string) {
  const freePlan = await prisma.plan.findUnique({ where: { key: "FREE" } });
  if (!freePlan) throw new Error("FREE plan is not seeded");

  const existing = await prisma.subscription.findUnique({ where: { workspaceId } });
  if (existing) return existing;

  return prisma.subscription.create({
    data: {
      workspaceId,
      planId: freePlan.id,
      status: SubscriptionStatus.ACTIVE,
      provider: BillingProvider.MOCK
    }
  });
}

export async function createCheckout(workspaceId: string, userId: string, email: string, planKey: "PRO" | "BUSINESS") {
  const plan = await prisma.plan.findUnique({ where: { key: planKey } });
  if (!plan) throw new Error("Plan not found");

  const provider = getBillingProvider();
  const session = await provider.createCheckoutSession({
    workspaceId,
    userId,
    email,
    planKey,
    successUrl: `${env.clientUrl}/billing?checkout=success`,
    cancelUrl: `${env.clientUrl}/billing?checkout=cancel`
  });

  await prisma.billingCustomer.upsert({
    where: { workspaceId },
    update: { provider: session.provider, providerCustomerId: session.customerId },
    create: { workspaceId, provider: session.provider, providerCustomerId: session.customerId }
  });

  await ensureWorkspaceSubscription(workspaceId);
  await prisma.subscription.update({
    where: { workspaceId },
    data: {
      provider: session.provider,
      providerCheckoutId: session.checkoutId,
      providerSubscriptionId: session.subscriptionId,
      planId: plan.id,
      status: SubscriptionStatus.INCOMPLETE
    }
  });

  return session;
}

export async function recordWebhookEvent(provider: BillingProvider, event: NormalizedBillingEvent) {
  const existing = await prisma.webhookEvent.findUnique({
    where: { provider_externalId: { provider, externalId: event.id } }
  });
  if (existing?.processedAt) {
    return { duplicate: true, event: existing };
  }

  const payload = event as unknown as Prisma.InputJsonValue;
  const record = await prisma.webhookEvent.upsert({
    where: { provider_externalId: { provider, externalId: event.id } },
    update: { type: event.type, payload },
    create: { provider, externalId: event.id, type: event.type, payload }
  });

  return { duplicate: false, event: record };
}

async function getWorkspaceOwner(workspaceId: string) {
  const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId }, include: { owner: true } });
  if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`);
  return workspace.owner;
}

export async function processNormalizedEvent(provider: BillingProvider, event: NormalizedBillingEvent) {
  const { duplicate } = await recordWebhookEvent(provider, event);
  if (duplicate) return { status: "duplicate" as const };

  const workspaceId = event.data.workspaceId;
  if (!workspaceId) throw new Error("Webhook event missing workspaceId");

  const owner = await getWorkspaceOwner(workspaceId);
  const planKey = event.data.planKey ?? "FREE";
  const plan = await prisma.plan.findUnique({ where: { key: planKey } });
  if (!plan) throw new Error(`Plan not found: ${planKey}`);

  await ensureWorkspaceSubscription(workspaceId);

  if (event.type === "checkout.session.completed" || (event.type === "customer.subscription.updated" && event.data.status === SubscriptionStatus.ACTIVE)) {
    await prisma.subscription.update({
      where: { workspaceId },
      data: {
        planId: plan.id,
        status: SubscriptionStatus.ACTIVE,
        provider,
        providerSubscriptionId: event.data.subscriptionId,
        providerCheckoutId: event.data.checkoutId,
        currentPeriodEnd: event.data.currentPeriodEnd ? new Date(event.data.currentPeriodEnd) : undefined,
        gracePeriodEndsAt: null,
        canceledAt: null,
        cancelAtPeriodEnd: false,
        lastPaymentError: null
      }
    });
    await createNotification({
      userId: owner.id,
      type: NotificationType.SUBSCRIPTION_ACTIVE,
      title: "Subscription active",
      message: `Your ${plan.name} plan is active.`,
      metadata: { eventType: event.type, planKey: plan.key }
    });
  }

  if (event.type === "invoice.payment_failed") {
    const gracePeriodEndsAt = event.data.gracePeriodEndsAt ? new Date(event.data.gracePeriodEndsAt) : new Date(Date.now() + env.gracePeriodDays * 24 * 60 * 60 * 1000);
    await prisma.subscription.update({
      where: { workspaceId },
      data: {
        status: SubscriptionStatus.PAST_DUE,
        gracePeriodEndsAt,
        lastPaymentError: event.data.paymentError ?? "Payment failed"
      }
    });
    await createNotification({
      userId: owner.id,
      type: NotificationType.PAYMENT_FAILED,
      title: "Payment failed",
      message: `Your payment failed. Your subscription is past due until ${gracePeriodEndsAt.toISOString()}. Please update payment to avoid cancellation.`,
      metadata: { eventType: event.type, gracePeriodEndsAt: gracePeriodEndsAt.toISOString() },
      email: {
        to: owner.email,
        subject: "InvoiceFlow payment failed - action required",
        text: `Hi ${owner.name},\n\nYour payment failed and your subscription is now past due. You have until ${gracePeriodEndsAt.toISOString()} to resolve payment before cancellation.\n\n- InvoiceFlow`
      }
    });
  }

  if (event.type === "customer.subscription.deleted" || event.data.status === SubscriptionStatus.CANCELED) {
    const freePlan = await prisma.plan.findUnique({ where: { key: "FREE" } });
    if (!freePlan) throw new Error("FREE plan not seeded");
    await prisma.subscription.update({
      where: { workspaceId },
      data: {
        planId: freePlan.id,
        status: SubscriptionStatus.CANCELED,
        canceledAt: new Date(),
        gracePeriodEndsAt: null,
        cancelAtPeriodEnd: false
      }
    });
    await createNotification({
      userId: owner.id,
      type: NotificationType.SUBSCRIPTION_CANCELED,
      title: "Subscription canceled",
      message: "Your paid subscription was canceled. Your account has been moved to the Free plan.",
      metadata: { eventType: event.type }
    });
  }

  await prisma.webhookEvent.update({
    where: { provider_externalId: { provider, externalId: event.id } },
    data: { processedAt: new Date(), processingError: null }
  });

  return { status: "processed" as const };
}

export async function deliverMockEvent(event: NormalizedBillingEvent) {
  const rawBody = JSON.stringify(event);
  const signature = (await import("../billing/MockBillingProvider.js")).signMockPayload(rawBody);
  const response = await fetch(`http://localhost:${env.port}/api/webhooks/billing`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "stripe-signature": signature
    },
    body: rawBody
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Mock webhook delivery failed: ${response.status} ${text}`);
  }
  return { ok: true, status: response.status, body: text };
}

export async function triggerMockCheckoutComplete(workspaceId: string) {
  const sub = await prisma.subscription.findUnique({ where: { workspaceId }, include: { plan: true } });
  if (!sub?.providerSubscriptionId) throw new Error("No mock subscription found for workspace");
  const customer = await prisma.billingCustomer.findUnique({ where: { workspaceId } });
  const mock = getMockBillingProvider();
  const planKey = (sub.plan.key === "BUSINESS" ? "BUSINESS" : "PRO") as "PRO" | "BUSINESS";
  const event = mock.createCheckoutCompletedEvent({
    workspaceId,
    planKey,
    customerId: customer?.providerCustomerId ?? `mock_cus_${workspaceId}`,
    subscriptionId: sub.providerSubscriptionId,
    checkoutId: sub.providerCheckoutId ?? `mock_cs_${workspaceId}`
  });
  return deliverMockEvent(event);
}

export async function triggerMockPaymentFailure(workspaceId: string) {
  const sub = await prisma.subscription.findUnique({ where: { workspaceId }, include: { plan: true } });
  if (!sub?.providerSubscriptionId) throw new Error("No mock subscription found for workspace");
  if (sub.plan.key === "FREE") throw new Error("Cannot fail payment for FREE plan");
  const customer = await prisma.billingCustomer.findUnique({ where: { workspaceId } });
  const mock = getMockBillingProvider();
  const planKey = sub.plan.key as "PRO" | "BUSINESS";
  const event = mock.createPaymentFailedEvent({
    workspaceId,
    planKey,
    customerId: customer?.providerCustomerId ?? `mock_cus_${workspaceId}`,
    subscriptionId: sub.providerSubscriptionId
  });
  return deliverMockEvent(event);
}

export async function triggerMockCancellation(workspaceId: string) {
  const sub = await prisma.subscription.findUnique({ where: { workspaceId }, include: { plan: true } });
  if (!sub?.providerSubscriptionId) throw new Error("No mock subscription found for workspace");
  if (sub.plan.key === "FREE") throw new Error("Cannot cancel FREE plan");
  const customer = await prisma.billingCustomer.findUnique({ where: { workspaceId } });
  const mock = getMockBillingProvider();
  const planKey = sub.plan.key as "PRO" | "BUSINESS";
  const event = mock.createSubscriptionDeletedEvent({
    workspaceId,
    planKey,
    customerId: customer?.providerCustomerId ?? `mock_cus_${workspaceId}`,
    subscriptionId: sub.providerSubscriptionId
  });
  return deliverMockEvent(event);
}
