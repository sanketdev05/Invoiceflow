import assert from "node:assert/strict";
import { BillingProvider } from "@prisma/client";
import { test } from "node:test";
import { loadEnv } from "../src/config/env.js";
import { shouldUseSecureCookie } from "../src/utils/auth.js";
import { normalizedBillingEventSchema } from "../src/billing/types.js";
import {
  assertWebhookIdentity,
  InvalidWebhookEventError
} from "../src/services/subscriptionService.js";

const productionConfig: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  BILLING_PROVIDER: "stripe",
  CLIENT_URL: "https://app.example.test",
  DATABASE_URL: "postgresql://invoiceflow:secret@localhost:5432/invoiceflow?sslmode=require",
  JWT_SECRET: "a".repeat(32),
  STRIPE_SECRET_KEY: `sk_live_${"a".repeat(32)}`,
  STRIPE_WEBHOOK_SECRET: `whsec_${"b".repeat(32)}`,
  STRIPE_PRICE_PRO_ID: "price_12345678",
  STRIPE_PRICE_BUSINESS_ID: "price_abcdefgh"
};

const checkoutEvent = {
  id: "evt_checkout",
  type: "checkout.session.completed",
  provider: "STRIPE",
  createdAt: new Date().toISOString(),
  data: {
    customerId: "cus_workspace1",
    subscriptionId: "sub_workspace1",
    checkoutId: "cs_workspace1",
    planKey: "PRO",
    workspaceId: "workspace1",
    status: "ACTIVE",
    raw: {}
  }
};

test("production configuration requires strong auth and complete live Stripe settings", () => {
  assert.throws(
    () => loadEnv({ ...productionConfig, JWT_SECRET: "dev-secret-change-me" }),
    /JWT_SECRET must be a non-default secret/
  );
  assert.throws(
    () => loadEnv({ ...productionConfig, JWT_SECRET: "short" }),
    /JWT_SECRET must be a non-default secret/
  );
  assert.throws(
    () => loadEnv({ ...productionConfig, STRIPE_WEBHOOK_SECRET: "dev-webhook-secret-change-me" }),
    /STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret/
  );
  assert.throws(
    () => loadEnv({ ...productionConfig, STRIPE_SECRET_KEY: `sk_test_${"a".repeat(32)}` }),
    /Production requires a live Stripe secret key/
  );
  assert.throws(
    () => loadEnv({ ...productionConfig, STRIPE_PRICE_PRO_ID: "" }),
    /require STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_PRO_ID/
  );
  assert.doesNotThrow(() => loadEnv(productionConfig));
});

test("staging accepts Stripe test credentials while retaining required configuration", () => {
  assert.doesNotThrow(() => loadEnv({
    ...productionConfig,
    NODE_ENV: "staging",
    STRIPE_SECRET_KEY: `sk_test_${"a".repeat(32)}`
  }));
  assert.equal(shouldUseSecureCookie("staging"), true);
  assert.equal(shouldUseSecureCookie("development"), false);
});

test("production and staging validate PostgreSQL TLS and trusted proxy allowlists", () => {
  assert.throws(
    () => loadEnv({ ...productionConfig, DATABASE_URL: "postgresql://invoiceflow:secret@localhost:5432/invoiceflow" }),
    /sslmode=require/
  );
  assert.doesNotThrow(() => loadEnv({
    ...productionConfig,
    DATABASE_URL: "postgresql://invoiceflow:secret@db.example.test:5432/invoiceflow?sslmode=require",
    TRUSTED_PROXIES: "127.0.0.1,::1"
  }));
  assert.throws(
    () => loadEnv({ ...productionConfig, TRUSTED_PROXIES: "proxy.internal" }),
    /comma-separated IP addresses/
  );
});

test("mock and unknown billing providers are rejected", () => {
  assert.throws(
    () => loadEnv({ NODE_ENV: "development", BILLING_PROVIDER: "mock" }),
    /BILLING_PROVIDER must be 'stripe'/
  );
  assert.throws(
    () => loadEnv({ NODE_ENV: "development", BILLING_PROVIDER: "unknown" }),
    /BILLING_PROVIDER must be 'stripe'/
  );
  assert.throws(
    () => loadEnv({ NODE_ENV: "prod", BILLING_PROVIDER: "stripe" }),
    /NODE_ENV must be development, test, staging, or production/
  );
});

test("Stripe checkout events allow a session-linked subscription before its ID is stored", () => {
  const parsed = normalizedBillingEventSchema.safeParse(checkoutEvent);
  assert.equal(parsed.success, true);

  const customer = {
    provider: BillingProvider.STRIPE,
    providerCustomerId: "cus_workspace1",
    workspaceId: "workspace1"
  };
  const subscription = {
    provider: BillingProvider.STRIPE,
    providerSubscriptionId: null,
    providerCheckoutId: "cs_workspace1",
    workspaceId: "workspace1",
    status: "INCOMPLETE" as const,
    lastProviderEventAt: null,
    plan: { key: "PRO" }
  };

  assert.doesNotThrow(() => assertWebhookIdentity(
    BillingProvider.STRIPE,
    checkoutEvent,
    customer,
    subscription
  ));
  assert.throws(
    () => assertWebhookIdentity(BillingProvider.STRIPE, checkoutEvent, customer, {
      ...subscription,
      workspaceId: "another-workspace"
    }),
    InvalidWebhookEventError
  );
  assert.throws(
    () => assertWebhookIdentity(BillingProvider.STRIPE, checkoutEvent, customer, {
      ...subscription,
      providerCheckoutId: "another-checkout"
    }),
    InvalidWebhookEventError
  );
  assert.doesNotThrow(() => assertWebhookIdentity(BillingProvider.STRIPE, checkoutEvent, customer, {
    ...subscription,
    status: "CANCELED",
    providerSubscriptionId: "sub_previous"
  }));
});
