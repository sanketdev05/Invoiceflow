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
      to: message.to,
      subject: message.subject,
      text: message.text
    });
  }
}

export function getEmailProvider(): EmailProvider {
  return new StubEmailProvider();
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const provider = getEmailProvider();
  await provider.send(message);
}
