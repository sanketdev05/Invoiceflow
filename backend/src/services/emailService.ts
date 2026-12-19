import { logger } from "../utils/logger.js";
import { env } from "../config/env.js";
import nodemailer from "nodemailer";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}

class SmtpEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    const transporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      auth: env.smtpUser || env.smtpPass
        ? { user: env.smtpUser, pass: env.smtpPass }
        : undefined
    });
    await transporter.sendMail({
      from: env.smtpFrom || "InvoiceFlow <no-reply@example.com>",
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html
    });
  }
}

class StubEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    logger.info("email_stub_send", {
      to: message.to,
      subject: message.subject,
      text: message.subject.includes("password-reset")
        ? "Password-reset OTP redacted"
        : message.text.includes("?token=")
          ? "Recovery email link redacted"
          : message.text
    });
  }
}

export function getEmailProvider(): EmailProvider {
  if (env.smtpHost) return new SmtpEmailProvider();
  return new StubEmailProvider();
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  if ((env.nodeEnv === "production" || env.nodeEnv === "staging") && !env.smtpHost) {
    throw new Error("Transactional email delivery is not configured.");
  }
  const provider = getEmailProvider();
  await provider.send(message);
}
