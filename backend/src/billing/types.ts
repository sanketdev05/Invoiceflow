import { BillingProvider, SubscriptionStatus } from "@prisma/client";

export type NormalizedBillingEventType =
  | "checkout.session.completed"
  | "customer.subscription.updated"
  | "invoice.payment_failed"
  | "customer.subscription.deleted";

export interface NormalizedBillingEvent {
  id: string;
  type: NormalizedBillingEventType;
  provider: BillingProvider;
  createdAt: string;
  data: {
    customerId?: string;
    subscriptionId?: string;
    checkoutId?: string;
    planKey?: "FREE" | "PRO" | "BUSINESS";
    workspaceId?: string;
    status?: SubscriptionStatus;
    currentPeriodEnd?: string;
    gracePeriodEndsAt?: string;
    cancelAtPeriodEnd?: boolean;
    paymentError?: string;
    raw: unknown;
  };
}

export interface CreateCheckoutInput {
  workspaceId: string;
  userId: string;
  email: string;
  planKey: "PRO" | "BUSINESS";
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSessionResult {
  provider: BillingProvider;
  checkoutId: string;
  url: string;
  customerId: string;
  subscriptionId: string;
}

export interface WebhookVerificationResult {
  valid: boolean;
  externalEventId?: string;
  payload?: unknown;
  type?: string;
  error?: string;
}
