import { BillingProvider as BillingProviderEnum } from "@prisma/client";
import Stripe from "stripe";
import { env } from "../config/env.js";
import { BillingProvider } from "./BillingProvider.js";
import {
  CheckoutSessionResult,
  CheckoutSessionLookup,
  CreateCheckoutInput,
  NormalizedBillingEvent,
  WebhookVerificationResult,
  BillingUnavailableError
} from "./types.js";

type StripeConfiguration = Pick<
  typeof env,
  | "stripeSecretKey"
  | "stripeWebhookSecret"
  | "stripePriceProId"
  | "stripePriceBusinessId"
  | "stripeBillingPortalConfigurationId"
>;

class StripeWebhookPayloadError extends Error {}

function referenceId(reference: string | { id: string } | null | undefined) {
  return typeof reference === "string" ? reference : reference?.id;
}

function requiredMetadata(metadata: Stripe.Metadata | null, key: string) {
  const value = metadata?.[key];
  if (!value) throw new StripeWebhookPayloadError(`Stripe event is missing ${key} metadata.`);
  return value;
}

export class StripeBillingProvider implements BillingProvider {
  readonly name = BillingProviderEnum.STRIPE;
  private stripeClient: Stripe | null = null;

  constructor(private readonly configuration: StripeConfiguration = env) {}

  private getClient() {
    if (!this.configuration.stripeSecretKey) {
      throw new BillingUnavailableError("Stripe billing is not configured. Configure the Stripe secret and try again.");
    }
    if (!this.stripeClient) {
      this.stripeClient = new Stripe(this.configuration.stripeSecretKey, {
        timeout: 20_000,
        maxNetworkRetries: 1
      });
    }
    return this.stripeClient;
  }

  private getPriceId(planKey: "PRO" | "BUSINESS") {
    const priceId = planKey === "PRO"
      ? this.configuration.stripePriceProId
      : this.configuration.stripePriceBusinessId;
    if (!priceId) throw new BillingUnavailableError(`Stripe billing is not configured for the ${planKey} plan.`);
    return priceId;
  }

  private planKeyForPrice(priceId: string): "PRO" | "BUSINESS" {
    if (priceId === this.configuration.stripePriceProId && priceId) return "PRO";
    if (priceId === this.configuration.stripePriceBusinessId && priceId) return "BUSINESS";
    throw new StripeWebhookPayloadError("Stripe event references an unconfigured Price ID.");
  }

  async createCheckoutSession(input: CreateCheckoutInput): Promise<CheckoutSessionResult> {
    const stripe = this.getClient();
    const priceId = this.getPriceId(input.planKey);
    const price = await stripe.prices.retrieve(priceId);
    if (
      !price.active
      || price.currency !== input.currency.toLowerCase()
      || price.unit_amount !== input.expectedPriceCents
      || price.recurring?.interval !== input.interval
      || price.recurring.interval_count !== 1
    ) {
      throw new BillingUnavailableError(`The configured Stripe Price for ${input.planKey} is not available for the monthly plan catalog.`);
    }

    let customerId = input.customerId;
    if (customerId) {
      const customer = await stripe.customers.retrieve(customerId);
      if ("deleted" in customer && customer.deleted) {
        customerId = undefined;
      } else if (customer.metadata.workspaceId !== input.workspaceId) {
        throw new Error("Stored Stripe customer does not belong to this workspace.");
      }
    }

    if (!customerId) {
      const customer = await stripe.customers.create({
        email: input.email,
        metadata: { workspaceId: input.workspaceId }
      }, {
        idempotencyKey: `invoiceflow-customer-${input.workspaceId}-${input.idempotencyKey}`
      });
      customerId = customer.id;
    }

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: input.workspaceId,
      metadata: {
        workspaceId: input.workspaceId,
        planKey: input.planKey
      },
      subscription_data: {
        metadata: {
          workspaceId: input.workspaceId,
          planKey: input.planKey
        }
      },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl
    }, { idempotencyKey: input.idempotencyKey });

    if (!session.url) throw new Error("Stripe did not return a hosted checkout URL.");
    const checkoutCustomerId = referenceId(session.customer);
    if (!checkoutCustomerId || checkoutCustomerId !== customerId) {
      throw new Error("Stripe checkout session returned an unexpected customer.");
    }

    return {
      provider: this.name,
      checkoutId: session.id,
      url: session.url,
      customerId,
      subscriptionId: referenceId(session.subscription) ?? null
    };
  }

  async retrieveCheckoutSession(checkoutId: string): Promise<CheckoutSessionLookup> {
    const session = await this.getClient().checkout.sessions.retrieve(checkoutId);
    const status = this.checkoutSessionStatus(session.status);
    const customerId = referenceId(session.customer);
    if (!customerId) throw new Error("Stripe Checkout Session has no customer.");
    if (status === "expired") {
      return { status, checkout: null };
    }
    if (status === "open" && !session.url) throw new Error("Open Stripe Checkout Session has no URL.");
    return {
      status,
      checkout: {
        provider: this.name,
        checkoutId: session.id,
        url: session.url ?? "",
        customerId,
        subscriptionId: referenceId(session.subscription) ?? null
      }
    };
  }

  private checkoutSessionStatus(status: Stripe.Checkout.Session.Status | null): CheckoutSessionLookup["status"] {
    if (status === "open") return "open";
    if (status === "complete") return "complete";
    if (status === "expired") return "expired";
    throw new Error("Stripe returned an unsupported Checkout Session status.");
  }

  async cancelSubscription(providerSubscriptionId: string): Promise<void> {
    const stripe = this.getClient();
    const subscription = await stripe.subscriptions.retrieve(providerSubscriptionId);
    if (subscription.status !== "canceled") {
      const canceled = await stripe.subscriptions.cancel(providerSubscriptionId, {}, {
        idempotencyKey: `invoiceflow-cancel-${providerSubscriptionId}`
      });
      if (canceled.status !== "canceled") {
        throw new Error("Stripe did not confirm immediate subscription cancellation.");
      }
    }
  }

  async scheduleSubscriptionCancellation(providerSubscriptionId: string): Promise<void> {
    const stripe = this.getClient();
    const subscription = await stripe.subscriptions.retrieve(providerSubscriptionId);
    if (subscription.status === "canceled") return;
    await stripe.subscriptions.update(providerSubscriptionId, {
      cancel_at_period_end: true
    });
  }

  async changeSubscriptionPlan(
    providerSubscriptionId: string,
    planKey: "PRO" | "BUSINESS",
    workspaceId: string
  ): Promise<void> {
    const stripe = this.getClient();
    const subscription = await stripe.subscriptions.retrieve(providerSubscriptionId);
    if (subscription.items.data.length !== 1) {
      throw new StripeWebhookPayloadError("Stripe subscription must contain exactly one plan item.");
    }
    const item = subscription.items.data[0];
    if (!item) throw new StripeWebhookPayloadError("Stripe subscription has no plan item.");
    const priceId = this.getPriceId(planKey);
    await stripe.subscriptions.update(providerSubscriptionId, {
      items: [{ id: item.id, price: priceId }],
      proration_behavior: "none",
      metadata: {
        workspaceId,
        planKey
      }
    });
  }

  async createBillingPortalSession(customerId: string, returnUrl: string): Promise<string> {
    const stripe = this.getClient();
    const configurationId = this.configuration.stripeBillingPortalConfigurationId;
    if (!configurationId) throw new Error("Stripe Billing Portal configuration is not configured.");
    const configuration = await stripe.billingPortal.configurations.retrieve(configurationId);
    if (
      configuration.features.subscription_cancel.enabled
      || configuration.features.subscription_update.enabled
      || !configuration.features.payment_method_update.enabled
    ) {
      throw new Error("Stripe Billing Portal must allow payment-method updates and disable subscription cancellation and plan changes.");
    }
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      configuration: configurationId,
      return_url: returnUrl
    });
    return session.url;
  }

  private normalizeSubscription(
    event: Stripe.Event,
    subscription: Stripe.Subscription,
    type: "customer.subscription.updated" | "customer.subscription.deleted" | "invoice.payment_failed"
  ): NormalizedBillingEvent {
    const customerId = referenceId(subscription.customer);
    if (!customerId) throw new StripeWebhookPayloadError("Stripe subscription has no customer.");

    if (subscription.items.data.length !== 1) {
      throw new StripeWebhookPayloadError("Stripe subscription must contain exactly one plan item.");
    }
    const item = subscription.items.data[0];
    if (!item) throw new StripeWebhookPayloadError("Stripe subscription has no plan item.");
    const planKey = this.planKeyForPrice(item.price.id);
    const metadataPlanKey = requiredMetadata(subscription.metadata, "planKey");
    const workspaceId = requiredMetadata(subscription.metadata, "workspaceId");
    if (metadataPlanKey !== planKey) {
      throw new StripeWebhookPayloadError("Stripe subscription metadata does not match its Price ID.");
    }

    const status = type === "invoice.payment_failed"
      ? "PAST_DUE"
      : subscription.status === "active"
        ? "ACTIVE"
        : subscription.status === "trialing"
          ? "TRIALING"
          : subscription.status === "incomplete"
            ? "INCOMPLETE"
            : subscription.status === "past_due" || subscription.status === "unpaid"
              ? "PAST_DUE"
              : subscription.status === "canceled" || subscription.status === "incomplete_expired"
                ? "CANCELED"
                : null;
    if (!status) throw new StripeWebhookPayloadError("Stripe subscription has an unsupported status.");

    const periodStart = Math.min(...subscription.items.data.map((subscriptionItem) => subscriptionItem.current_period_start));
    const periodEnd = Math.max(...subscription.items.data.map((subscriptionItem) => subscriptionItem.current_period_end));
    return {
      id: event.id,
      type,
      provider: this.name,
      createdAt: new Date(event.created * 1000).toISOString(),
      data: {
        customerId,
        subscriptionId: subscription.id,
        planKey,
        workspaceId,
        status,
        ...(Number.isFinite(periodStart) ? { currentPeriodStart: new Date(periodStart * 1000).toISOString() } : {}),
        ...(Number.isFinite(periodEnd) ? { currentPeriodEnd: new Date(periodEnd * 1000).toISOString() } : {}),
        cancelAtPeriodEnd: subscription.cancel_at_period_end,
        ...(type === "invoice.payment_failed" ? { paymentError: "Stripe reported a failed subscription payment." } : {}),
        raw: event
      }
    };
  }

  private async normalizeEvent(event: Stripe.Event): Promise<NormalizedBillingEvent | null> {
    const stripe = this.getClient();
    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      if (session.mode !== "subscription" || session.status !== "complete") {
        throw new StripeWebhookPayloadError("Stripe checkout completion is not a completed subscription session.");
      }
      const subscriptionId = referenceId(session.subscription);
      const customerId = referenceId(session.customer);
      if (!subscriptionId || !customerId) {
        throw new StripeWebhookPayloadError("Stripe checkout session is missing its customer or subscription.");
      }
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const normalized = this.normalizeSubscription(event, subscription, "customer.subscription.updated");
      if (normalized.data.customerId !== customerId) {
        throw new StripeWebhookPayloadError("Stripe checkout and subscription customers do not match.");
      }
      const sessionWorkspaceId = requiredMetadata(session.metadata, "workspaceId");
      const sessionPlanKey = requiredMetadata(session.metadata, "planKey");
      if (normalized.data.workspaceId !== sessionWorkspaceId || normalized.data.planKey !== sessionPlanKey) {
        throw new StripeWebhookPayloadError("Stripe checkout metadata does not match its subscription.");
      }
      return {
        ...normalized,
        type: "checkout.session.completed",
        data: { ...normalized.data, checkoutId: session.id }
      };
    }

    if (event.type === "customer.subscription.updated") {
      return this.normalizeSubscription(event, event.data.object, event.type);
    }

    if (event.type === "customer.subscription.deleted") {
      return this.normalizeSubscription(event, event.data.object, event.type);
    }

    if (event.type === "invoice.payment_failed") {
      const subscriptionReference = event.data.object.parent?.subscription_details?.subscription;
      if (!subscriptionReference) return null;
      const subscriptionId = referenceId(subscriptionReference);
      if (!subscriptionId) return null;
      const subscription = typeof subscriptionReference === "string"
        ? await stripe.subscriptions.retrieve(subscriptionReference)
        : subscriptionReference;
      return this.normalizeSubscription(event, subscription, event.type);
    }

    return null;
  }

  async verifyAndParseWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>
  ): Promise<WebhookVerificationResult & { normalizedEvents?: NormalizedBillingEvent[] }> {
    const signature = headers["stripe-signature"];
    if (typeof signature !== "string") {
      return { valid: false, error: "Missing Stripe signature." };
    }
    if (!this.configuration.stripeWebhookSecret) {
      return { valid: false, error: "STRIPE_WEBHOOK_SECRET is not configured." };
    }

    let event: Stripe.Event;
    try {
      event = this.getClient().webhooks.constructEvent(
        rawBody,
        signature,
        this.configuration.stripeWebhookSecret
      );
    } catch {
      return { valid: false, error: "Stripe webhook signature or payload is invalid." };
    }

    try {
      const normalized = await this.normalizeEvent(event);
      return {
        valid: true,
        externalEventId: event.id,
        payload: event,
        type: event.type,
        normalizedEvents: normalized ? [normalized] : []
      };
    } catch (error) {
      if (error instanceof StripeWebhookPayloadError) {
        return { valid: false, error: "Stripe webhook event does not match the configured billing catalog." };
      }
      throw error;
    }
  }
}
