import crypto from "crypto";
import { BillingProvider as BillingProviderEnum, SubscriptionStatus } from "@prisma/client";
import { env } from "../config/env.js";
import { BillingProvider } from "./BillingProvider.js";
import {
  CheckoutSessionResult,
  CreateCheckoutInput,
  NormalizedBillingEvent,
  NormalizedBillingEventType,
  WebhookVerificationResult
} from "./types.js";

function nowIso() {
  return new Date().toISOString();
}

function addDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function addMonths(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString();
}

export function signMockPayload(rawBody: string, secret = env.mockWebhookSecret): string {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

export function verifyMockSignature(rawBody: string, header: string | undefined, secret = env.mockWebhookSecret): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")) as [string, string][]);
  const timestamp = parts.t;
  const signature = parts.v1;
  if (!timestamp || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

export class MockBillingProvider implements BillingProvider {
  readonly name = BillingProviderEnum.MOCK;

  async createCheckoutSession(input: CreateCheckoutInput): Promise<CheckoutSessionResult> {
    const suffix = crypto.randomUUID();
    const customerId = `mock_cus_${input.workspaceId}`;
    const subscriptionId = `mock_sub_${suffix}`;
    const checkoutId = `mock_cs_${suffix}`;
    const url = `${env.clientUrl}/billing/mock-checkout?checkoutId=${encodeURIComponent(checkoutId)}&subscriptionId=${encodeURIComponent(subscriptionId)}&plan=${encodeURIComponent(input.planKey)}&workspaceId=${encodeURIComponent(input.workspaceId)}`;
    return { provider: this.name, checkoutId, url, customerId, subscriptionId };
  }

  async cancelSubscription(_providerSubscriptionId: string): Promise<void> {
    // Real Stripe would call the API. Mock cancellation is represented via webhook events.
  }

  buildEvent(params: {
    type: NormalizedBillingEventType;
    workspaceId: string;
    planKey: "FREE" | "PRO" | "BUSINESS";
    customerId: string;
    subscriptionId: string;
    checkoutId?: string;
    status: SubscriptionStatus;
    currentPeriodEnd?: string;
    gracePeriodEndsAt?: string;
    cancelAtPeriodEnd?: boolean;
    paymentError?: string;
  }): NormalizedBillingEvent {
    const id = `mock_evt_${crypto.randomUUID()}`;
    return {
      id,
      type: params.type,
      provider: this.name,
      createdAt: nowIso(),
      data: {
        customerId: params.customerId,
        subscriptionId: params.subscriptionId,
        checkoutId: params.checkoutId,
        planKey: params.planKey,
        workspaceId: params.workspaceId,
        status: params.status,
        currentPeriodEnd: params.currentPeriodEnd,
        gracePeriodEndsAt: params.gracePeriodEndsAt,
        cancelAtPeriodEnd: params.cancelAtPeriodEnd,
        paymentError: params.paymentError,
        raw: {
          id,
          object: "event",
          type: params.type,
          created: Math.floor(Date.now() / 1000),
          data: {
            object: {
              id: params.subscriptionId,
              customer: params.customerId,
              status: params.status.toLowerCase(),
              metadata: { workspaceId: params.workspaceId, planKey: params.planKey },
              current_period_end: params.currentPeriodEnd ? Math.floor(new Date(params.currentPeriodEnd).getTime() / 1000) : undefined
            }
          }
        }
      }
    };
  }

  createCheckoutCompletedEvent(input: { workspaceId: string; planKey: "PRO" | "BUSINESS"; customerId: string; subscriptionId: string; checkoutId: string }): NormalizedBillingEvent {
    return this.buildEvent({
      type: "checkout.session.completed",
      workspaceId: input.workspaceId,
      planKey: input.planKey,
      customerId: input.customerId,
      subscriptionId: input.subscriptionId,
      checkoutId: input.checkoutId,
      status: SubscriptionStatus.ACTIVE,
      currentPeriodEnd: addMonths(1)
    });
  }

  createSubscriptionUpdatedEvent(input: { workspaceId: string; planKey: "PRO" | "BUSINESS"; customerId: string; subscriptionId: string; status?: SubscriptionStatus }): NormalizedBillingEvent {
    return this.buildEvent({
      type: "customer.subscription.updated",
      workspaceId: input.workspaceId,
      planKey: input.planKey,
      customerId: input.customerId,
      subscriptionId: input.subscriptionId,
      status: input.status ?? SubscriptionStatus.ACTIVE,
      currentPeriodEnd: addMonths(1)
    });
  }

  createPaymentFailedEvent(input: { workspaceId: string; planKey: "PRO" | "BUSINESS"; customerId: string; subscriptionId: string }): NormalizedBillingEvent {
    return this.buildEvent({
      type: "invoice.payment_failed",
      workspaceId: input.workspaceId,
      planKey: input.planKey,
      customerId: input.customerId,
      subscriptionId: input.subscriptionId,
      status: SubscriptionStatus.PAST_DUE,
      gracePeriodEndsAt: addDays(env.gracePeriodDays),
      paymentError: "Mock payment failure: card declined"
    });
  }

  createSubscriptionDeletedEvent(input: { workspaceId: string; planKey: "PRO" | "BUSINESS"; customerId: string; subscriptionId: string }): NormalizedBillingEvent {
    return this.buildEvent({
      type: "customer.subscription.deleted",
      workspaceId: input.workspaceId,
      planKey: input.planKey,
      customerId: input.customerId,
      subscriptionId: input.subscriptionId,
      status: SubscriptionStatus.CANCELED
    });
  }

  async verifyAndParseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): Promise<WebhookVerificationResult & { normalizedEvents?: NormalizedBillingEvent[] }> {
    const raw = rawBody.toString("utf8");
    const signatureHeader = headers["stripe-signature"] ?? headers["x-mock-signature"];
    const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
    const valid = verifyMockSignature(raw, signature);
    if (!valid) {
      return { valid: false, error: "Invalid mock webhook signature" };
    }
    const payload = JSON.parse(raw) as NormalizedBillingEvent;
    return {
      valid: true,
      externalEventId: payload.id,
      payload,
      type: payload.type,
      normalizedEvents: [payload]
    };
  }
}
