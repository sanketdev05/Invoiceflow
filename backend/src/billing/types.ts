import { BillingProvider, SubscriptionStatus } from "@prisma/client";
import { z } from "zod";

const dateTimeSchema = z.string().refine((value) => !Number.isNaN(Date.parse(value)));

export const normalizedBillingEventSchema = z.object({
  id: z.string().min(1),
  type: z.enum([
    "checkout.session.completed",
    "customer.subscription.updated",
    "invoice.payment_failed",
    "customer.subscription.deleted"
  ]),
  provider: z.literal("STRIPE"),
  createdAt: dateTimeSchema,
  data: z.object({
    customerId: z.string().min(1),
    subscriptionId: z.string().min(1),
    checkoutId: z.string().min(1).optional(),
    planKey: z.enum(["FREE", "PRO", "BUSINESS"]),
    workspaceId: z.string().min(1),
    status: z.enum(["INCOMPLETE", "ACTIVE", "PAST_DUE", "CANCELED", "TRIALING"]),
    currentPeriodStart: dateTimeSchema.optional(),
    currentPeriodEnd: dateTimeSchema.optional(),
    gracePeriodEndsAt: dateTimeSchema.optional(),
    cancelAtPeriodEnd: z.boolean().optional(),
    paymentError: z.string().optional(),
    raw: z.record(z.string(), z.unknown())
  }).strict()
}).strict().superRefine((event, context) => {
  if (event.type === "checkout.session.completed" && !event.data.checkoutId) {
    context.addIssue({
      code: "custom",
      path: ["data", "checkoutId"],
      message: "Checkout completion events require a checkout ID."
    });
  }
  if (event.type === "invoice.payment_failed" && event.data.status !== "PAST_DUE") {
    context.addIssue({
      code: "custom",
      path: ["data", "status"],
      message: "Payment failure events must mark the subscription past due."
    });
  }
  if (event.type === "customer.subscription.deleted" && event.data.status !== "CANCELED") {
    context.addIssue({
      code: "custom",
      path: ["data", "status"],
      message: "Subscription deletion events must cancel the subscription."
    });
  }
});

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
    currentPeriodStart?: string;
    currentPeriodEnd?: string;
    gracePeriodEndsAt?: string;
    cancelAtPeriodEnd?: boolean;
    paymentError?: string;
    raw: unknown;
  };
}

export interface CreateCheckoutInput {
  workspaceId: string;
  email: string;
  planKey: "PRO" | "BUSINESS";
  idempotencyKey: string;
  expectedPriceCents: number;
  currency: string;
  interval: string;
  customerId?: string;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSessionResult {
  provider: BillingProvider;
  checkoutId: string;
  url: string;
  customerId: string;
  subscriptionId: string | null;
}

export interface CheckoutSessionLookup {
  status: "open" | "complete" | "expired";
  checkout: CheckoutSessionResult | null;
}

export interface WebhookVerificationResult {
  valid: boolean;
  externalEventId?: string;
  payload?: unknown;
  type?: string;
  error?: string;
}

export class BillingUnavailableError extends Error {
  readonly statusCode = 503;
}
