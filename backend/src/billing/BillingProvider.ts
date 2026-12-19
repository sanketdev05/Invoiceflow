import { BillingProvider as BillingProviderEnum } from "@prisma/client";
import {
  CheckoutSessionResult,
  CheckoutSessionLookup,
  CreateCheckoutInput,
  NormalizedBillingEvent,
  WebhookVerificationResult
} from "./types.js";

export interface BillingProvider {
  readonly name: BillingProviderEnum;
  createCheckoutSession(input: CreateCheckoutInput): Promise<CheckoutSessionResult>;
  retrieveCheckoutSession(checkoutId: string): Promise<CheckoutSessionLookup>;
  cancelSubscription(providerSubscriptionId: string): Promise<void>;
  scheduleSubscriptionCancellation(providerSubscriptionId: string): Promise<void>;
  changeSubscriptionPlan(providerSubscriptionId: string, planKey: "PRO" | "BUSINESS", workspaceId: string): Promise<void>;
  createBillingPortalSession(customerId: string, returnUrl: string): Promise<string>;
  verifyAndParseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): Promise<WebhookVerificationResult & { normalizedEvents?: NormalizedBillingEvent[] }>;
}
