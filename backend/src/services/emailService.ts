import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}

class StubEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    logger.info("email_stub_send", {
      from: env.emailFrom,
      to: message.to,
      subject: message.subject,
      text: message.text
    });
  }
}

// Placeholder adapters for future real providers.
class UnconfiguredEmailProvider implements EmailProvider {
  constructor(private readonly providerName: string) { }

  async send(message: EmailMessage): Promise<void> {
    logger.warn("email_provider_unconfigured", {
      provider: this.providerName,
      to: message.to,
      subject: message.subject
    });
  }
}

class ResendEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    if (!env.resendApiKey) {
      logger.warn("email_provider_unconfigured", {
        provider: "resend",
        to: message.to,
        subject: message.subject
      });
      logger.info("email_stub_send", {
        from: env.emailFrom,
        to: message.to,
        subject: message.subject,
        text: message.text
      });
      return;
    }
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: env.emailFrom,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {})
      })
    });
    if (!response.ok) {
      const details = await response.text();
      logger.error("resend_verification_email_failed", { status: response.status, details });
      throw new Error("Could not send verification email.");
    }
  }
}

export function getEmailProvider(): EmailProvider {
  switch (env.emailProvider) {
    case "resend":
      return new ResendEmailProvider();
    case "smtp":
    case "sendgrid":
      return new UnconfiguredEmailProvider(env.emailProvider);
    case "stub":
    default:
      return new StubEmailProvider();
  }
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const provider = getEmailProvider();
  await provider.send(message);
}
