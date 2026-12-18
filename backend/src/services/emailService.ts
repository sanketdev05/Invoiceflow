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

export function getEmailProvider(): EmailProvider {
  switch (env.emailProvider) {
    case "smtp":
    case "resend":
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
