import { BillingProvider } from "./BillingProvider.js";
import { StripeBillingProvider } from "./StripeBillingProvider.js";

const provider: BillingProvider = new StripeBillingProvider();

export function getBillingProvider(): BillingProvider {
  return provider;
}

export * from "./types.js";
export * from "./BillingProvider.js";
export * from "./StripeBillingProvider.js";
