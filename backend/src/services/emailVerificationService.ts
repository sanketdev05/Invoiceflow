import { createHash, randomBytes, randomInt } from "node:crypto";
import { EmailVerificationPurpose, Prisma } from "@prisma/client";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { sendEmail } from "./emailService.js";
import { hashPassword } from "../utils/auth.js";

const verificationLifetimeMs = 24 * 60 * 60 * 1000;
const passwordResetLifetimeMs = 10 * 60 * 1000;

export class RecoveryTokenError extends Error {
  readonly statusCode = 400;
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function createEmailVerification(input: {
  purpose: EmailVerificationPurpose;
  email: string;
  userId?: string;
  clientId?: string;
}, database: Pick<Prisma.TransactionClient, "emailVerification"> = prisma) {
  const passwordReset = input.purpose === EmailVerificationPurpose.PASSWORD_RESET;
  const token = passwordReset
    ? String(randomInt(100000, 1000000))
    : randomBytes(32).toString("base64url");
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
      expiresAt: new Date(Date.now() + (passwordReset ? passwordResetLifetimeMs : verificationLifetimeMs)),
      userId: input.userId,
      clientId: input.clientId
    }
  });

  if (passwordReset) {
    await sendEmail({
      to: input.email,
      subject: "Your InvoiceFlow password-reset OTP",
      text: `Your InvoiceFlow password-reset OTP is ${token}.\n\nIt expires in 10 minutes and can only be used once.`
    });
    return token;
  }

  const verificationPath = "/verify-email";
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

export async function verifyPasswordResetOtp(otp: string) {
  const record = await prisma.emailVerification.findUnique({
    where: { tokenHash: tokenHash(otp) }
  });
  if (!record) throw new RecoveryTokenError("This password-reset OTP is invalid.");
  if (record.purpose !== EmailVerificationPurpose.PASSWORD_RESET) throw new RecoveryTokenError("This verification code cannot reset a password.");
  if (record.verifiedAt) throw new RecoveryTokenError("This password-reset OTP has already been used.");
  if (record.expiresAt <= new Date()) throw new RecoveryTokenError("This password-reset OTP has expired.");
  if (!record.userId) throw new RecoveryTokenError("This password-reset OTP is invalid.");
  return { verified: true };
}

export async function verifyEmailToken(token: string) {
  const record = await prisma.emailVerification.findUnique({
    where: { tokenHash: tokenHash(token) }
  });
  if (!record) throw new RecoveryTokenError("This verification link is invalid.");
  if (record.verifiedAt) return { alreadyVerified: true, purpose: record.purpose };
  if (record.expiresAt <= new Date()) throw new RecoveryTokenError("This verification link has expired.");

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
  if (!record) throw new RecoveryTokenError("This password-reset link is invalid.");
  if (record.purpose !== EmailVerificationPurpose.PASSWORD_RESET) throw new RecoveryTokenError("This verification link cannot reset a password.");
  if (record.verifiedAt) throw new RecoveryTokenError("This password-reset link has already been used.");
  if (record.expiresAt <= new Date()) throw new RecoveryTokenError("This password-reset link has expired.");
  if (!record.userId) throw new RecoveryTokenError("This password-reset link is invalid.");

  await prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT "id" FROM "EmailVerification" WHERE "id" = ${record.id} FOR UPDATE`;
    const locked = await transaction.emailVerification.findUnique({ where: { id: record.id } });
    if (
      !locked
      || locked.verifiedAt
      || locked.expiresAt <= new Date()
      || locked.purpose !== EmailVerificationPurpose.PASSWORD_RESET
      || locked.userId !== record.userId
    ) {
      throw new RecoveryTokenError("This password-reset link is invalid or has already been used.");
    }
    const user = await transaction.user.findUnique({
      where: { id: locked.userId! },
      select: { email: true }
    });
    if (!user || user.email !== locked.email) {
      throw new RecoveryTokenError("This password-reset link is no longer valid for this account.");
    }
    const consumed = await transaction.emailVerification.updateMany({
      where: { id: locked.id, verifiedAt: null, expiresAt: { gt: new Date() } },
      data: { verifiedAt: new Date() }
    });
    if (consumed.count !== 1) {
      throw new RecoveryTokenError("This password-reset link has already been used.");
    }
    const passwordHash = await hashPassword(newPassword);
    await transaction.user.update({
      where: { id: record.userId! },
      data: { passwordHash }
    });
    await transaction.authSession.updateMany({
      where: { userId: record.userId!, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    await transaction.emailVerification.updateMany({
      where: { userId: record.userId!, purpose: EmailVerificationPurpose.PASSWORD_RESET, verifiedAt: null },
      data: { verifiedAt: new Date() }
    });
  });
}
