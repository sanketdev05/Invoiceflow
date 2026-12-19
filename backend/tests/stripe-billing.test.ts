import assert from "node:assert/strict";
import { test } from "node:test";
import Stripe from "stripe";
import { StripeBillingProvider } from "../src/billing/StripeBillingProvider.js";
import { BillingUnavailableError } from "../src/billing/types.js";

const signingSecret = `whsec_${"s".repeat(32)}`;
const configuration = {
  stripeSecretKey: `sk_test_${"k".repeat(32)}`,
  stripeWebhookSecret: signingSecret,
  stripePriceProId: "price_12345678",
  stripePriceBusinessId: "price_abcdefgh"
};
const stripe = new Stripe(configuration.stripeSecretKey);

function subscriptionEvent(priceId = "price_12345678") {
  const now = Math.floor(Date.now() / 1000);
  return JSON.stringify({
    id: "evt_subscription_updated",
    object: "event",
    api_version: "2026-03-25.clover",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: "sub_workspace1",
        object: "subscription",
        customer: "cus_workspace1",
        status: "active",
        cancel_at_period_end: false,
        metadata: { workspaceId: "workspace1", planKey: "PRO" },
        items: {
          object: "list",
          data: [{
            id: "si_workspace1",
            object: "subscription_item",
            current_period_start: now,
            current_period_end: now + 2_592_000,
            price: { id: priceId }
          }]
        }
      }
    },
    livemode: false,
    pending_webhooks: 1,
    request: null,
    type: "customer.subscription.updated"
  });
}

function signature(payload: string, timestamp?: number) {
  return stripe.webhooks.generateTestHeaderString({
    payload,
    secret: signingSecret,
    ...(timestamp === undefined ? {} : { timestamp })
  });
}

test("Stripe webhook signature verification normalizes a subscription update", async () => {
  const rawBody = subscriptionEvent();
  const provider = new StripeBillingProvider(configuration);
  const result = await provider.verifyAndParseWebhook(
    Buffer.from(rawBody),
    { "stripe-signature": signature(rawBody) }
  );

  assert.equal(result.valid, true);
  assert.equal(result.externalEventId, "evt_subscription_updated");
  const normalized = result.normalizedEvents?.[0];
  assert.equal(normalized?.data.customerId, "cus_workspace1");
  assert.equal(normalized?.data.subscriptionId, "sub_workspace1");
  assert.equal(normalized?.data.workspaceId, "workspace1");
  assert.equal(normalized?.data.planKey, "PRO");
  assert.equal(normalized?.data.status, "ACTIVE");
  assert.equal(normalized?.data.cancelAtPeriodEnd, false);
  assert.ok(normalized?.data.currentPeriodStart);
  assert.ok(normalized?.data.currentPeriodEnd);
});

test("Stripe webhooks reject stale signatures and unconfigured Price IDs", async () => {
  const provider = new StripeBillingProvider(configuration);
  const rawBody = subscriptionEvent();
  const stale = await provider.verifyAndParseWebhook(
    Buffer.from(rawBody),
    { "stripe-signature": signature(rawBody, Math.floor(Date.now() / 1000) - 301) }
  );
  assert.equal(stale.valid, false);

  const unknownPriceEvent = subscriptionEvent("price_unknown1234");
  const unknownPrice = await provider.verifyAndParseWebhook(
    Buffer.from(unknownPriceEvent),
    { "stripe-signature": signature(unknownPriceEvent) }
  );
  assert.equal(unknownPrice.valid, false);
});

test("Stripe checkout returns a billing configuration error before contacting Stripe", async () => {
  const provider = new StripeBillingProvider({
    stripeSecretKey: "",
    stripeWebhookSecret: "",
    stripePriceProId: "",
    stripePriceBusinessId: ""
  });

  await assert.rejects(
    provider.createCheckoutSession({
      workspaceId: "workspace1",
      email: "owner@example.com",
      planKey: "PRO",
      idempotencyKey: "checkout-test",
      expectedPriceCents: 1500,
      currency: "usd",
      interval: "month",
      successUrl: "http://localhost:5173/billing?checkout=success",
      cancelUrl: "http://localhost:5173/billing?checkout=cancel"
    }),
    (error: unknown) => error instanceof BillingUnavailableError && error.statusCode === 503
  );
});
