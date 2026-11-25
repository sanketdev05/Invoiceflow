import { BillingProvider as BillingProviderEnum } from "@prisma/client";
import { BillingProvider } from "./BillingProvider.js";
import {
  CheckoutSessionResult,
  CreateCheckoutInput,
  NormalizedBillingEvent,
  WebhookVerificationResult
} from "./types.js";

/**
 * Skeleton adapter for real Stripe integration.
 * Replace method bodies with Stripe SDK calls and Stripe webhook signature verification
 * while keeping the BillingProvider interface unchanged.
 */
export class StripeBillingProvider implements BillingProvider {
  readonly name = BillingProviderEnum.STRIPE;

  async createCheckoutSession(_input: CreateCheckoutInput): Promise<CheckoutSessionResult> {
    throw new Error("StripeBillingProvider.createCheckoutSession is not configured. Set BILLING_PROVIDER=mock or implement Stripe SDK integration.");
  }

  async cancelSubscription(_providerSubscriptionId: string): Promise<void> {
    throw new Error("StripeBillingProvider.cancelSubscription is not configured.");
  }

  async verifyAndParseWebhook(_rawBody: Buffer, _headers: Record<string, string | string[] | undefined>): Promise<WebhookVerificationResult & { normalizedEvents?: NormalizedBillingEvent[] }> {
    return {
      valid: false,
      error: "Stripe webhook verification is not configured. Implement Stripe signature verification and event normalization."
    };
  }
}
