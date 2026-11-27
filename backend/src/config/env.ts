import dotenv from "dotenv";

dotenv.config();

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? "development",
  clientUrl: required("CLIENT_URL", "http://localhost:5173"),
  databaseUrl: required("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/invoiceflow?schema=public"),
  jwtSecret: required("JWT_SECRET", "dev-secret-change-me"),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  cookieName: process.env.COOKIE_NAME ?? "invoiceflow_token",
  billingProvider: (process.env.BILLING_PROVIDER ?? "mock").toLowerCase(),
  mockWebhookSecret: process.env.MOCK_WEBHOOK_SECRET ?? "mock_webhook_secret",
  gracePeriodDays: Number(process.env.GRACE_PERIOD_DAYS ?? 7),
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  emailProvider: (process.env.EMAIL_PROVIDER ?? "resend").toLowerCase(),
  emailFrom: process.env.EMAIL_FROM ?? "InvoiceFlow <no-reply@invoiceflow.local>",
  resendApiKey: process.env.RESEND_API_KEY ?? ""
};
