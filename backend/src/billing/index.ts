import { env } from "../config/env.js";
import { BillingProvider } from "./BillingProvider.js";
import { MockBillingProvider } from "./MockBillingProvider.js";
import { StripeBillingProvider } from "./StripeBillingProvider.js";

let provider: BillingProvider | null = null;

export function getBillingProvider(): BillingProvider {
  if (provider) return provider;
  if (env.billingProvider === "stripe") {
    provider = new StripeBillingProvider();
  } else {
    provider = new MockBillingProvider();
  }
  return provider;
}

export function getMockBillingProvider(): MockBillingProvider {
  const current = getBillingProvider();
  if (!(current instanceof MockBillingProvider)) {
    throw new Error("Mock billing provider is not active. Set BILLING_PROVIDER=mock.");
  }
  return current;
}

export * from "./types.js";
export * from "./BillingProvider.js";
export * from "./MockBillingProvider.js";
export * from "./StripeBillingProvider.js";
