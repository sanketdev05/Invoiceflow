import dotenv from "dotenv";
import { isIP } from "node:net";

dotenv.config();

const developmentJwtSecret = "dev-secret-change-me";

function required(source: NodeJS.ProcessEnv, name: string, fallback?: string): string {
  const value = source[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function loadEnv(source: NodeJS.ProcessEnv) {
  const nodeEnv = source.NODE_ENV?.trim().toLowerCase() ?? "development";
  const isProduction = nodeEnv === "production" || nodeEnv === "staging";
  if (!["development", "test", "production", "staging"].includes(nodeEnv)) {
    throw new Error("NODE_ENV must be development, test, staging, or production.");
  }
  const rawBillingProvider = source.BILLING_PROVIDER ?? "stripe";
  const billingProvider = rawBillingProvider.toLowerCase();

  if (billingProvider !== "stripe") {
    throw new Error("BILLING_PROVIDER must be 'stripe'; mock billing is no longer supported.");
  }

  const clientUrl = required(source, "CLIENT_URL", isProduction ? undefined : "http://localhost:5173");
  let parsedClientUrl: URL;
  try {
    parsedClientUrl = new URL(clientUrl);
  } catch {
    throw new Error("CLIENT_URL must be a valid URL.");
  }
  if (isProduction && parsedClientUrl.protocol !== "https:") {
    throw new Error("CLIENT_URL must use HTTPS in production and staging.");
  }

  const backendUrl = source.BACKEND_URL
    ?? source.RENDER_EXTERNAL_URL
    ?? (isProduction ? parsedClientUrl.origin : "http://localhost:4000");
  let parsedBackendUrl: URL;
  try {
    parsedBackendUrl = new URL(backendUrl);
  } catch {
    throw new Error("BACKEND_URL must be a valid URL.");
  }
  if (isProduction && parsedBackendUrl.protocol !== "https:") {
    throw new Error("BACKEND_URL must use HTTPS in production and staging.");
  }

  const databaseUrl = required(
    source,
    "DATABASE_URL",
    isProduction ? undefined : "postgresql://postgres:postgres@localhost:5432/invoiceflow?schema=public"
  );
  let parsedDatabaseUrl: URL;
  try {
    parsedDatabaseUrl = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL.");
  }
  if (parsedDatabaseUrl.protocol !== "postgres:" && parsedDatabaseUrl.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must be a PostgreSQL connection URL.");
  }
  const sslMode = parsedDatabaseUrl.searchParams.get("sslmode");
  if (isProduction) {
    if (!sslMode || !["require", "verify-full"].includes(sslMode.toLowerCase())) {
      throw new Error("DATABASE_URL must use sslmode=require or sslmode=verify-full in production and staging.");
    }
  }

  const trustedProxies = (source.TRUSTED_PROXIES ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (trustedProxies.some((value) => isIP(value) === 0)) {
    throw new Error("TRUSTED_PROXIES must contain only comma-separated IP addresses.");
  }

  const jwtSecret = required(source, "JWT_SECRET", isProduction ? undefined : developmentJwtSecret);
  if (isProduction && (jwtSecret === developmentJwtSecret || Buffer.byteLength(jwtSecret, "utf8") < 32)) {
    throw new Error("JWT_SECRET must be a non-default secret of at least 32 bytes in production.");
  }

  const stripeSecretKey = source.STRIPE_SECRET_KEY ?? "";
  const stripeWebhookSecret = source.STRIPE_WEBHOOK_SECRET ?? "";
  const stripePriceProId = source.STRIPE_PRICE_PRO_ID ?? "";
  const stripePriceBusinessId = source.STRIPE_PRICE_BUSINESS_ID ?? "";
  const stripeBillingPortalConfigurationId = source.STRIPE_BILLING_PORTAL_CONFIGURATION_ID ?? "";
  if (stripeSecretKey && (!/^sk_(test|live)_/.test(stripeSecretKey) || stripeSecretKey.length < 24)) {
    throw new Error("STRIPE_SECRET_KEY must be a Stripe secret key.");
  }
  if (stripeWebhookSecret && (!stripeWebhookSecret.startsWith("whsec_") || stripeWebhookSecret.length < 24)) {
    throw new Error("STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret.");
  }
  if (stripePriceProId && !/^price_[A-Za-z0-9]{8,}$/.test(stripePriceProId)) {
    throw new Error("STRIPE_PRICE_PRO_ID must be a Stripe Price ID.");
  }
  if (stripePriceBusinessId && !/^price_[A-Za-z0-9]{8,}$/.test(stripePriceBusinessId)) {
    throw new Error("STRIPE_PRICE_BUSINESS_ID must be a Stripe Price ID.");
  }
  if (stripePriceProId && stripePriceProId === stripePriceBusinessId) {
    throw new Error("STRIPE_PRICE_PRO_ID and STRIPE_PRICE_BUSINESS_ID must be different.");
  }
  if (stripeBillingPortalConfigurationId && !stripeBillingPortalConfigurationId.startsWith("bpc_")) {
    throw new Error("STRIPE_BILLING_PORTAL_CONFIGURATION_ID must be a Stripe Billing Portal Configuration ID.");
  }

  if (isProduction) {
    if (!stripeSecretKey || !stripeWebhookSecret || !stripePriceProId || !stripePriceBusinessId) {
      throw new Error("Production and staging require STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_PRO_ID, and STRIPE_PRICE_BUSINESS_ID.");
    }
    if (nodeEnv === "production" && !stripeSecretKey.startsWith("sk_live_")) {
      throw new Error("Production requires a live Stripe secret key.");
    }
  }

  const googleClientId = source.GOOGLE_CLIENT_ID ?? source.BETTER_AUTH_GOOGLE_CLIENT_ID ?? "";
  const googleClientSecret = source.GOOGLE_CLIENT_SECRET ?? source.BETTER_AUTH_GOOGLE_CLIENT_SECRET ?? "";
  const googleOAuthRedirectUrl = source.GOOGLE_OAUTH_REDIRECT_URL
    ?? `${parsedBackendUrl.origin}/api/gmail/oauth/callback`;
  try {
    const parsedRedirect = new URL(googleOAuthRedirectUrl);
    if (isProduction && parsedRedirect.protocol !== "https:") {
      throw new Error("GOOGLE_OAUTH_REDIRECT_URL must use HTTPS in production and staging.");
    }
  } catch {
    throw new Error("GOOGLE_OAUTH_REDIRECT_URL must be a valid URL.");
  }
  const gmailTokenEncryptionKey = source.GMAIL_TOKEN_ENCRYPTION_KEY ?? "";
  if (gmailTokenEncryptionKey) {
    const key = Buffer.from(gmailTokenEncryptionKey, "base64");
    if (key.length !== 32) {
      throw new Error("GMAIL_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
    }
  }

  const smtpHost = source.SMTP_HOST?.trim() ?? "";
  const smtpPort = Number(source.SMTP_PORT ?? 587);
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    throw new Error("SMTP_PORT must be an integer between 1 and 65535.");
  }
  const smtpSecure = (source.SMTP_SECURE ?? "false").trim().toLowerCase();
  if (!["true", "false"].includes(smtpSecure)) {
    throw new Error("SMTP_SECURE must be true or false.");
  }
  const smtpUser = source.SMTP_USER?.trim() ?? "";
  const smtpPass = source.SMTP_PASS ?? "";
  const smtpFrom = source.SMTP_FROM?.trim() ?? "";

  const port = Number(source.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  const gracePeriodDays = Number(source.GRACE_PERIOD_DAYS ?? 7);
  if (!Number.isInteger(gracePeriodDays) || gracePeriodDays < 1) {
    throw new Error("GRACE_PERIOD_DAYS must be a positive integer.");
  }

  return {
    port,
    nodeEnv,
    clientUrl,
    backendUrl,
    databaseUrl,
    databaseSslMode: sslMode?.toLowerCase(),
    trustedProxies,
    jwtSecret,
    jwtExpiresIn: source.JWT_EXPIRES_IN ?? "7d",
    cookieName: source.COOKIE_NAME ?? "invoiceflow_token",
    billingProvider,
    gracePeriodDays,
    stripeSecretKey,
    stripeWebhookSecret,
    stripePriceProId,
    stripePriceBusinessId,
    stripeBillingPortalConfigurationId,
    googleClientId,
    googleClientSecret,
    googleOAuthRedirectUrl,
    gmailTokenEncryptionKey,
    smtpHost,
    smtpPort,
    smtpSecure: smtpSecure === "true",
    smtpUser,
    smtpPass,
    smtpFrom
  };
}

export const env = loadEnv(process.env);
