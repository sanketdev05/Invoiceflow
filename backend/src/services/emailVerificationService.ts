import { createHash, randomBytes } from "node:crypto";
import { EmailVerificationPurpose, Prisma } from "@prisma/client";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { sendEmail } from "./emailService.js";
import { hashPassword } from "../utils/auth.js";

const verificationLifetimeMs = 24 * 60 * 60 * 1000;

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function createEmailVerification(input: {
  purpose: EmailVerificationPurpose;
  email: string;
  userId?: string;
  clientId?: string;
}, database: Pick<Prisma.TransactionClient, "emailVerification"> = prisma) {
  const token = randomBytes(32).toString("base64url");
  await database.emailVerification.deleteMany({
    where: {
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.clientId ? { clientId: input.clientId } : {}),
      purpose: input.purpose,
      verifiedAt: null
    }
  });
  await database.emailVerification.create({
    data: {
      purpose: input.purpose,
      email: input.email,
      tokenHash: tokenHash(token),
      expiresAt: new Date(Date.now() + verificationLifetimeMs),
      userId: input.userId,
      clientId: input.clientId
    }
  });

  const verificationPath = input.purpose === EmailVerificationPurpose.PASSWORD_RESET
    ? "/reset-password"
    : "/verify-email";
  const link = `${env.clientUrl}${verificationPath}?token=${encodeURIComponent(token)}`;
  await sendEmail({
    to: input.email,
    subject: input.purpose === EmailVerificationPurpose.CLIENT
      ? "Verify your client email"
      : "Verify your InvoiceFlow email",
    text: `Verify this email address with InvoiceFlow:\n\n${link}\n\nThis link expires in 24 hours.`,
  });
  return token;
}

export async function verifyEmailToken(token: string) {
  const record = await prisma.emailVerification.findUnique({
    where: { tokenHash: tokenHash(token) }
  });
  if (!record) throw new Error("This verification link is invalid.");
  if (record.verifiedAt) return { alreadyVerified: true, purpose: record.purpose };
  if (record.expiresAt <= new Date()) throw new Error("This verification link has expired.");

  if (record.purpose === EmailVerificationPurpose.CLIENT) {
    if (!record.clientId) throw new Error("This verification link is invalid.");
    await prisma.$transaction(async (transaction) => {
      await transaction.client.update({
        where: { id: record.clientId! },
        data: { emailVerifiedAt: new Date() }
      });
      await transaction.emailVerification.update({
        where: { id: record.id },
        data: { verifiedAt: new Date() }
      });
    });
  } else {
    if (!record.userId) throw new Error("This verification link is invalid.");
    await prisma.$transaction(async (transaction) => {
      if (record.purpose === EmailVerificationPurpose.ACCOUNT) {
        await transaction.user.update({
          where: { id: record.userId! },
          data: { emailVerifiedAt: new Date() }
        });
      } else {
        const user = await transaction.user.findUnique({ where: { id: record.userId! }, select: { pendingEmail: true } });
        if (user?.pendingEmail !== record.email) throw new Error("This email change is no longer pending.");
        const existing = await transaction.user.findUnique({ where: { email: record.email } });
        if (existing && existing.id !== record.userId) throw new Error("That email address is already in use.");
        await transaction.user.update({
          where: { id: record.userId! },
          data: { email: record.email, pendingEmail: null, emailVerifiedAt: new Date() }
        });
      }
      await transaction.emailVerification.update({
        where: { id: record.id },
        data: { verifiedAt: new Date() }
      });
    });
  }
  return { alreadyVerified: false, purpose: record.purpose };
}

export async function resetPasswordWithToken(token: string, newPassword: string) {
  const record = await prisma.emailVerification.findUnique({
    where: { tokenHash: tokenHash(token) }
  });
  if (!record) throw new Error("This password-reset link is invalid.");
  if (record.purpose !== EmailVerificationPurpose.PASSWORD_RESET) throw new Error("This verification link cannot reset a password.");
  if (record.verifiedAt) throw new Error("This password-reset link has already been used.");
  if (record.expiresAt <= new Date()) throw new Error("This password-reset link has expired.");
  if (!record.userId) throw new Error("This password-reset link is invalid.");

  await prisma.$transaction(async (transaction) => {
    const passwordHash = await hashPassword(newPassword);
    await transaction.user.update({
      where: { id: record.userId! },
      data: { passwordHash }
    });
    await transaction.authSession.updateMany({
      where: { userId: record.userId!, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    await transaction.emailVerification.update({
      where: { id: record.id },
      data: { verifiedAt: new Date() }
    });
  });
}
