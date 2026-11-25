import { BillingProvider as BillingProviderEnum } from "@prisma/client";
import {
  CheckoutSessionResult,
  CreateCheckoutInput,
  NormalizedBillingEvent,
  WebhookVerificationResult
} from "./types.js";

export interface BillingProvider {
  readonly name: BillingProviderEnum;
  createCheckoutSession(input: CreateCheckoutInput): Promise<CheckoutSessionResult>;
  cancelSubscription(providerSubscriptionId: string): Promise<void>;
  verifyAndParseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): Promise<WebhookVerificationResult & { normalizedEvents?: NormalizedBillingEvent[] }>;
}
