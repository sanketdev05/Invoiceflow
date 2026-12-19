import { randomUUID } from "node:crypto";
import { BillingProvider, NotificationType, Prisma, SubscriptionStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { getBillingProvider, NormalizedBillingEvent } from "../billing/index.js";
import { CheckoutSessionResult } from "../billing/types.js";
import { createNotification } from "./notificationService.js";
import { logger } from "../utils/logger.js";

type WorkspaceSubscriptionStore = Pick<Prisma.TransactionClient, "plan" | "subscription">;

export async function ensureWorkspaceSubscription(
  workspaceId: string,
  database: WorkspaceSubscriptionStore = prisma
) {
  const freePlan = await database.plan.findUnique({ where: { key: "FREE" } });
  if (!freePlan) throw new Error("FREE plan is not seeded");

  const existing = await database.subscription.findUnique({ where: { workspaceId } });
  if (existing) return existing;

  return database.subscription.create({
    data: {
      workspaceId,
      planId: freePlan.id,
      status: SubscriptionStatus.ACTIVE,
      provider: BillingProvider.STRIPE
    }
  });
}

export class BillingActionConflictError extends Error {
  readonly statusCode = 409;
}

async function reserveCheckoutAttempt(workspaceId: string, planId: string) {
  while (true) {
    const reservation = await prisma.$transaction(async (transaction) => {
      const current = await transaction.subscription.findUnique({ where: { workspaceId } });
      if (!current) throw new Error("Workspace subscription was not created.");
      const currentPlan = await transaction.plan.findUnique({ where: { id: current.planId } });
      if (current.status === SubscriptionStatus.INCOMPLETE && current.planId !== planId) {
        throw new BillingActionConflictError("Finish or wait for the pending checkout before choosing another plan.");
      }
      if (current.status === SubscriptionStatus.INCOMPLETE && current.providerCheckoutId) {
        const attemptId = current.checkoutAttemptId ?? randomUUID();
        if (!current.checkoutAttemptId) {
          const claimed = await transaction.subscription.updateMany({
            where: {
              workspaceId,
              status: SubscriptionStatus.INCOMPLETE,
              providerCheckoutId: current.providerCheckoutId,
              checkoutAttemptId: null
            },
            data: { checkoutAttemptId: attemptId }
          });
          if (!claimed.count) return null;
        }
        return {
          attemptId,
          checkoutId: current.providerCheckoutId
        };
      }

      const attemptId = current.status === SubscriptionStatus.INCOMPLETE && current.checkoutAttemptId
        ? current.checkoutAttemptId
        : randomUUID();
      const claimed = await transaction.subscription.updateMany({
        where: {
          workspaceId,
          status: current.status,
          planId: current.planId,
          providerCheckoutId: current.providerCheckoutId,
          checkoutAttemptId: current.checkoutAttemptId
        },
        data: {
          provider: BillingProvider.STRIPE,
          providerCheckoutId: null,
          providerSubscriptionId: currentPlan?.key !== "FREE"
            ? current.providerSubscriptionId
            : null,
          checkoutAttemptId: attemptId,
          planId: currentPlan?.key !== "FREE"
            ? current.planId
            : planId,
          status: currentPlan?.key !== "FREE"
            ? current.status
            : SubscriptionStatus.INCOMPLETE,
          ...(currentPlan?.key === "FREE"
            ? {
                currentPeriodStart: null,
                currentPeriodEnd: null,
                gracePeriodEndsAt: null,
                canceledAt: null,
                cancelAtPeriodEnd: false,
                lastPaymentError: null,
                lastProviderEventAt: null
              }
            : {})
        }
      });
      if (!claimed.count) return null;
      return { attemptId, checkoutId: null };
    });

    if (!reservation) continue;
    if (!reservation.checkoutId) {
      if (!reservation.attemptId) throw new Error("Checkout attempt could not be reserved.");
      return { attemptId: reservation.attemptId, checkout: null };
    }

    const provider = getBillingProvider();
    const existing = await provider.retrieveCheckoutSession(reservation.checkoutId);
    if (existing.status === "open" && existing.checkout) {
      return { attemptId: reservation.attemptId, checkout: existing.checkout };
    }
    if (existing.status === "complete" && existing.checkout) {
      await persistCheckoutResult(workspaceId, planId, reservation.attemptId, existing.checkout);
      throw new BillingActionConflictError("Checkout has completed; wait for Stripe to confirm the subscription.");
    }

    const attemptId = randomUUID();
    const rotated = await prisma.subscription.updateMany({
      where: {
        workspaceId,
        status: SubscriptionStatus.INCOMPLETE,
        providerCheckoutId: reservation.checkoutId,
        checkoutAttemptId: reservation.attemptId
      },
      data: {
        providerCheckoutId: null,
        providerSubscriptionId: null,
        checkoutAttemptId: attemptId
      }
    });
    if (rotated.count) return { attemptId, checkout: null };
  }
}

async function persistCheckoutResult(
  workspaceId: string,
  planId: string,
  attemptId: string,
  session: CheckoutSessionResult
) {
  await prisma.$transaction(async (transaction) => {
    const current = await transaction.subscription.findUnique({ where: { workspaceId } });
    if (!current) throw new Error("Workspace subscription was not created.");
    if (current.checkoutAttemptId !== attemptId) {
      throw new BillingActionConflictError("Checkout was replaced before it could be saved.");
    }

    await transaction.billingCustomer.upsert({
      where: { workspaceId },
      update: { provider: session.provider, providerCustomerId: session.customerId },
      create: { workspaceId, provider: session.provider, providerCustomerId: session.customerId }
    });
    const paidPlanSwitch = ["ACTIVE", "TRIALING", "PAST_DUE"].includes(current.status)
      && current.providerSubscriptionId !== null;
    await transaction.subscription.update({
      where: { workspaceId },
      data: {
        provider: session.provider,
        providerCheckoutId: session.checkoutId,
        providerSubscriptionId: paidPlanSwitch
          ? current.providerSubscriptionId
          : session.subscriptionId ?? current.providerSubscriptionId,
        planId: paidPlanSwitch ? current.planId : planId,
        checkoutAttemptId: attemptId
      }
    });
  });
}

export async function createCheckout(workspaceId: string, email: string, planKey: "PRO" | "BUSINESS") {
  const plan = await prisma.plan.findUnique({ where: { key: planKey } });
  if (!plan) throw new Error("Plan not found");
  await ensureWorkspaceSubscription(workspaceId);
  const reservation = await reserveCheckoutAttempt(workspaceId, plan.id);
  if (reservation.checkout) {
    await persistCheckoutResult(workspaceId, plan.id, reservation.attemptId, reservation.checkout);
    return reservation.checkout;
  }

  const customer = await prisma.billingCustomer.findUnique({ where: { workspaceId } });
  const provider = getBillingProvider();
  const session = await provider.createCheckoutSession({
    workspaceId,
    email,
    planKey,
    idempotencyKey: `invoiceflow-checkout-${reservation.attemptId}`,
    expectedPriceCents: plan.priceCents,
    currency: plan.currency,
    interval: plan.interval,
    ...(customer?.provider === BillingProvider.STRIPE ? { customerId: customer.providerCustomerId } : {}),
    successUrl: `${env.clientUrl}/billing?checkout=success`,
    cancelUrl: `${env.clientUrl}/billing?checkout=cancel`
  });

  await persistCheckoutResult(workspaceId, plan.id, reservation.attemptId, session);

  return session;
}

export async function changeWorkspaceSubscriptionPlan(
  workspaceId: string,
  planKey: "PRO" | "BUSINESS"
) {
  const subscription = await prisma.subscription.findUnique({
    where: { workspaceId },
    include: { plan: true }
  });
  if (!subscription) throw new BillingActionConflictError("No subscription is available.");
  if (subscription.plan.key === "FREE") {
    throw new BillingActionConflictError("Use checkout to start a paid plan.");
  }
  if (subscription.plan.key === planKey) return { changed: false, planKey };
  if (
    subscription.provider !== BillingProvider.STRIPE
    || !subscription.providerSubscriptionId
  ) {
    throw new BillingActionConflictError("There is no active Stripe subscription to change.");
  }

  await getBillingProvider().changeSubscriptionPlan(
    subscription.providerSubscriptionId,
    planKey,
    workspaceId
  );
  const plan = await prisma.plan.findUnique({ where: { key: planKey } });
  if (!plan) throw new Error("Plan not found");
  await prisma.subscription.update({
    where: { workspaceId },
    data: {
      planId: plan.id,
      cancelAtPeriodEnd: false,
      canceledAt: null
    }
  });
  const owner = await getWorkspaceOwner(workspaceId);
  await createNotification({
    userId: owner.id,
    type: NotificationType.GENERAL,
    title: "Subscription plan updated",
    message: `Your workspace plan changed to ${plan.name}.`,
    metadata: { planKey, source: "customer_request" }
  });
  return { changed: true, planKey };
}

export async function createBillingPortalSession(workspaceId: string) {
  if (!env.stripeBillingPortalConfigurationId) {
    throw new BillingActionConflictError("Stripe Billing Portal is not configured.");
  }
  const customer = await prisma.billingCustomer.findUnique({ where: { workspaceId } });
  if (!customer || customer.provider !== BillingProvider.STRIPE) {
    throw new BillingActionConflictError("No Stripe billing account is available for this workspace.");
  }
  return getBillingProvider().createBillingPortalSession(
    customer.providerCustomerId,
    `${env.clientUrl}/billing`
  );
}

type WebhookEventStore = Pick<Prisma.TransactionClient, "webhookEvent">;
type WebhookIdentityStore = Pick<Prisma.TransactionClient, "billingCustomer" | "subscription">;
type WorkspaceStore = Pick<Prisma.TransactionClient, "workspace">;
type DowngradeStore = Pick<Prisma.TransactionClient, "plan" | "subscription" | "workspace" | "notification">;

export async function recordWebhookEvent(
  provider: BillingProvider,
  event: NormalizedBillingEvent,
  database: WebhookEventStore = prisma
) {
  const existing = await database.webhookEvent.findUnique({
    where: { provider_externalId: { provider, externalId: event.id } }
  });
  if (existing?.processedAt) {
    return { duplicate: true, event: existing };
  }

  const payload = event as unknown as Prisma.InputJsonValue;
  const record = await database.webhookEvent.upsert({
    where: { provider_externalId: { provider, externalId: event.id } },
    update: { type: event.type, payload },
    create: { provider, externalId: event.id, type: event.type, payload }
  });

  return { duplicate: false, event: record };
}

export class InvalidWebhookEventError extends Error {}
export class WebhookRecordsNotReadyError extends Error {}

export function isBillingEventStaleOrEqual(
  eventAt: Date,
  lastProviderEventAt: Date | null | undefined
) {
  return !!lastProviderEventAt && eventAt <= lastProviderEventAt;
}

interface StoredBillingCustomer {
  provider: BillingProvider;
  providerCustomerId: string;
  workspaceId: string;
}

interface StoredSubscription {
  provider: BillingProvider;
  providerSubscriptionId: string | null;
  providerCheckoutId: string | null;
  workspaceId: string;
  status: SubscriptionStatus;
  lastProviderEventAt: Date | null;
  plan: { key: string };
}

export function assertWebhookIdentity(
  provider: BillingProvider,
  event: NormalizedBillingEvent,
  customer: StoredBillingCustomer | null,
  subscription: StoredSubscription | null
) {
  const { customerId, subscriptionId, workspaceId, planKey, checkoutId } = event.data;
  if (
    event.provider !== provider
    || !customerId
    || !subscriptionId
    || !workspaceId
    || !planKey
  ) {
    throw new InvalidWebhookEventError("Webhook event is missing valid billing identity.");
  }
  if (!customer || !subscription) {
    throw new WebhookRecordsNotReadyError("Webhook billing records are not available yet.");
  }

  const staleCancellationFollowUp = subscription.status === SubscriptionStatus.CANCELED
    && subscription.lastProviderEventAt !== null
    && new Date(event.createdAt) <= subscription.lastProviderEventAt;
  const planMismatch = subscription.plan.key !== planKey
    && event.type !== "customer.subscription.deleted"
    && event.type !== "checkout.session.completed"
    && !staleCancellationFollowUp;
  if (
    customer.provider !== provider
    || customer.providerCustomerId !== customerId
    || subscription.provider !== provider
    || (event.type !== "checkout.session.completed"
      && subscription.providerSubscriptionId !== subscriptionId)
    || customer.workspaceId !== workspaceId
    || subscription.workspaceId !== workspaceId
    || planMismatch
    || (event.type === "checkout.session.completed" && subscription.providerCheckoutId !== checkoutId)
  ) {
    throw new InvalidWebhookEventError("Webhook billing identity does not match stored records.");
  }
}

async function validateStoredWebhookIdentity(
  provider: BillingProvider,
  event: NormalizedBillingEvent,
  database: WebhookIdentityStore = prisma
) {
  const { customerId, subscriptionId, workspaceId } = event.data;
  if (!customerId || !subscriptionId || !workspaceId) {
    throw new InvalidWebhookEventError("Webhook event is missing valid billing identity.");
  }
  const [customer, subscription] = await Promise.all([
    database.billingCustomer.findUnique({
      where: {
        provider_providerCustomerId: {
          provider,
          providerCustomerId: customerId
        }
      }
    }),
    event.type === "checkout.session.completed"
      ? database.subscription.findUnique({ where: { workspaceId }, include: { plan: true } })
      : database.subscription.findUnique({
        where: { providerSubscriptionId: subscriptionId },
        include: { plan: true }
      })
  ]);
  if (event.type !== "checkout.session.completed" && !subscription) {
    throw new InvalidWebhookEventError("Webhook subscription identity does not match stored records.");
  }
  assertWebhookIdentity(provider, event, customer, subscription);
}

async function getWorkspaceOwner(workspaceId: string, database: WorkspaceStore = prisma) {
  const workspace = await database.workspace.findUnique({ where: { id: workspaceId }, include: { owner: true } });
  if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`);
  return workspace.owner;
}

async function downgradeToFree(
  workspaceId: string,
  providerSubscriptionId: string,
  eventAt: Date,
  message: string,
  metadata: Prisma.InputJsonValue,
  database: DowngradeStore = prisma,
  expectedGracePeriodAt?: Date
) {
  const freePlan = await database.plan.findUnique({ where: { key: "FREE" } });
  if (!freePlan) throw new Error("FREE plan not seeded");

  const updated = await database.subscription.updateMany({
    where: {
      workspaceId,
      provider: BillingProvider.STRIPE,
      providerSubscriptionId,
      ...(expectedGracePeriodAt
        ? {
          status: SubscriptionStatus.PAST_DUE,
          gracePeriodEndsAt: { lte: expectedGracePeriodAt }
        }
        : { status: { not: SubscriptionStatus.CANCELED } })
    },
    data: {
      planId: freePlan.id,
      status: SubscriptionStatus.CANCELED,
      canceledAt: eventAt,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      gracePeriodEndsAt: null,
      cancelAtPeriodEnd: false,
      lastProviderEventAt: eventAt
    }
  });

  if (updated.count) {
    const owner = await getWorkspaceOwner(workspaceId, database);
    await createNotification({
      userId: owner.id,
      type: NotificationType.SUBSCRIPTION_CANCELED,
      title: "Subscription canceled",
      message,
      metadata
    }, database);
  }
  return updated.count > 0;
}

export async function cancelWorkspaceSubscription(workspaceId: string) {
  const subscription = await prisma.subscription.findUnique({
    where: { workspaceId },
    include: { plan: true }
  });
  if (!subscription || subscription.plan.key === "FREE" || subscription.status === SubscriptionStatus.CANCELED) {
    return { canceled: false };
  }
  if (subscription.provider !== BillingProvider.STRIPE || !subscription.providerSubscriptionId) {
    throw new BillingActionConflictError("There is no active Stripe subscription to cancel.");
  }

  await getBillingProvider().scheduleSubscriptionCancellation(subscription.providerSubscriptionId);
  await prisma.subscription.update({
    where: { workspaceId },
    data: { cancelAtPeriodEnd: true }
  });
  const owner = await getWorkspaceOwner(workspaceId);
  await createNotification({
    userId: owner.id,
    type: NotificationType.SUBSCRIPTION_CANCELED,
    title: "Subscription cancellation scheduled",
    message: `Your paid subscription will remain active until ${subscription.currentPeriodEnd ? new Date(subscription.currentPeriodEnd).toLocaleDateString() : "the end of the billing period"}. It will then move to the Free plan.`,
    metadata: { source: "customer_request", subscriptionId: subscription.id }
  });
  return { canceled: true, cancelAtPeriodEnd: true };
}

export async function cancelPastDueSubscription(
  workspaceId: string,
  subscriptionId: string,
  providerSubscriptionId: string | null,
  cancelProviderSubscription: (id: string) => Promise<void> = (id) => getBillingProvider().cancelSubscription(id)
) {
  if (!providerSubscriptionId) {
    throw new Error(`Past-due Stripe subscription ${subscriptionId} has no provider subscription ID.`);
  }
  return prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT "id" FROM "Subscription" WHERE "id" = ${subscriptionId} FOR UPDATE`;
    const subscription = await transaction.subscription.findUnique({ where: { id: subscriptionId } });
    const now = new Date();
    if (
      !subscription
      || subscription.workspaceId !== workspaceId
      || subscription.provider !== BillingProvider.STRIPE
      || subscription.providerSubscriptionId !== providerSubscriptionId
      || subscription.status !== SubscriptionStatus.PAST_DUE
      || !subscription.gracePeriodEndsAt
      || subscription.gracePeriodEndsAt > now
    ) {
      return false;
    }

    await cancelProviderSubscription(providerSubscriptionId);
    return downgradeToFree(
      workspaceId,
      providerSubscriptionId,
      now,
      "Your grace period ended and the subscription was canceled. Your account is now on the Free plan.",
      { source: "grace_period_expired", subscriptionId },
      transaction,
      now
    );
  });
}

export async function processNormalizedEvent(provider: BillingProvider, event: NormalizedBillingEvent) {
  try {
    return await prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${provider}:${event.id}`}, 0))::text`;

    const existing = await transaction.webhookEvent.findUnique({
      where: { provider_externalId: { provider, externalId: event.id } }
    });
    if (existing?.processedAt) return { status: "duplicate" as const };

    const workspaceId = event.data.workspaceId;
    const subscriptionId = event.data.subscriptionId;
    if (!workspaceId || !subscriptionId) throw new Error("Webhook event missing billing identity");

    await transaction.$queryRaw`SELECT "id" FROM "Subscription" WHERE "workspaceId" = ${workspaceId} FOR UPDATE`;
    const eventAt = new Date(event.createdAt);
    const current = await transaction.subscription.findUnique({ where: { workspaceId }, include: { plan: true } });
    if (!current) throw new WebhookRecordsNotReadyError("Workspace subscription is not available yet.");
    await validateStoredWebhookIdentity(provider, event, transaction);
    if (isBillingEventStaleOrEqual(eventAt, current.lastProviderEventAt)) {
      await recordWebhookEvent(provider, event, transaction);
      await transaction.webhookEvent.update({
        where: { provider_externalId: { provider, externalId: event.id } },
        data: { processedAt: new Date(), processingError: null }
      });
      return { status: "processed" as const };
    }

    const { duplicate } = await recordWebhookEvent(provider, event, transaction);
    if (duplicate) return { status: "duplicate" as const };
    if (
      event.type === "checkout.session.completed"
      && current.providerSubscriptionId
      && current.providerSubscriptionId !== subscriptionId
    ) {
      await getBillingProvider().cancelSubscription(current.providerSubscriptionId);
    }

    const owner = await getWorkspaceOwner(workspaceId, transaction);
    const planKey = event.data.planKey;
    if (!planKey) throw new InvalidWebhookEventError("Webhook event is missing a plan.");
    const plan = await transaction.plan.findUnique({ where: { key: planKey } });
    if (!plan) throw new Error(`Plan not found: ${planKey}`);
    const eventStatus = event.data.status;

    if (
      event.type === "checkout.session.completed"
      || event.type === "customer.subscription.updated"
    ) {
      if (!eventStatus) throw new InvalidWebhookEventError("Subscription event is missing a status.");
      if (
        eventStatus === SubscriptionStatus.ACTIVE
        || eventStatus === SubscriptionStatus.TRIALING
        || eventStatus === SubscriptionStatus.INCOMPLETE
      ) {
        const shouldNotify = eventStatus !== SubscriptionStatus.INCOMPLETE
          && (current.status !== eventStatus || current.planId !== plan.id);
        await transaction.subscription.update({
          where: { workspaceId },
          data: {
            planId: plan.id,
            status: eventStatus,
            provider,
            providerSubscriptionId: subscriptionId,
            ...(event.data.checkoutId ? { providerCheckoutId: event.data.checkoutId } : {}),
            currentPeriodStart: event.data.currentPeriodStart ? new Date(event.data.currentPeriodStart) : undefined,
            currentPeriodEnd: event.data.currentPeriodEnd ? new Date(event.data.currentPeriodEnd) : undefined,
            gracePeriodEndsAt: null,
            canceledAt: null,
            cancelAtPeriodEnd: event.data.cancelAtPeriodEnd ?? false,
            lastPaymentError: null,
            lastProviderEventAt: eventAt
          }
        });
        if (shouldNotify) {
          await createNotification({
            userId: owner.id,
            type: NotificationType.SUBSCRIPTION_ACTIVE,
            title: "Subscription active",
            message: `Your ${plan.name} plan is active.`,
            metadata: { eventType: event.type, planKey: plan.key }
          }, transaction);
        }
      } else if (eventStatus === SubscriptionStatus.PAST_DUE) {
        const gracePeriodEndsAt = current.status === SubscriptionStatus.PAST_DUE && current.gracePeriodEndsAt
          ? current.gracePeriodEndsAt
          : new Date(Date.now() + env.gracePeriodDays * 24 * 60 * 60 * 1000);
        await transaction.subscription.update({
          where: { workspaceId },
          data: {
            planId: plan.id,
            status: SubscriptionStatus.PAST_DUE,
            provider,
            providerSubscriptionId: subscriptionId,
            gracePeriodEndsAt,
            lastPaymentError: event.data.paymentError ?? current.lastPaymentError,
            lastProviderEventAt: eventAt
          }
        });
      } else if (eventStatus === SubscriptionStatus.CANCELED) {
        await downgradeToFree(
          workspaceId,
          subscriptionId,
          eventAt,
          "Your paid subscription was canceled. Your account has been moved to the Free plan.",
          { eventType: event.type },
          transaction
        );
      }
    }

    if (event.type === "invoice.payment_failed") {
      const gracePeriodEndsAt = current.status === SubscriptionStatus.PAST_DUE && current.gracePeriodEndsAt
        ? current.gracePeriodEndsAt
        : new Date(Date.now() + env.gracePeriodDays * 24 * 60 * 60 * 1000);
      await transaction.subscription.update({
        where: { workspaceId },
        data: {
          planId: plan.id,
          status: SubscriptionStatus.PAST_DUE,
          provider,
          providerSubscriptionId: subscriptionId,
          gracePeriodEndsAt,
          lastPaymentError: event.data.paymentError ?? "Payment failed",
          lastProviderEventAt: eventAt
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
      }, transaction);
    }

    if (event.type === "customer.subscription.deleted") {
      await downgradeToFree(
        workspaceId,
        subscriptionId,
        eventAt,
        "Your paid subscription was canceled. Your account has been moved to the Free plan.",
        { eventType: event.type },
        transaction
      );
    }

    await transaction.webhookEvent.update({
      where: { provider_externalId: { provider, externalId: event.id } },
      data: { processedAt: new Date(), processingError: null }
    });

      return { status: "processed" as const };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook processing failed";
    try {
      await prisma.webhookEvent.upsert({
        where: { provider_externalId: { provider, externalId: event.id } },
        create: {
          provider,
          externalId: event.id,
          type: event.type,
          payload: event as unknown as Prisma.InputJsonValue,
          processingError: message
        },
        update: { processingError: message }
      });
    } catch (recordError) {
      logger.error("webhook_processing_error_persist_failed", { error: recordError instanceof Error ? recordError.message : String(recordError) });
    }
    throw error;
  }
}
