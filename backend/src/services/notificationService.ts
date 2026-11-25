import { NotificationType, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { sendEmail } from "./emailService.js";

export async function createNotification(params: {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  metadata?: Prisma.InputJsonValue;
  email?: { to: string; subject: string; text: string };
}) {
  const notification = await prisma.notification.create({
    data: {
      userId: params.userId,
      type: params.type,
      title: params.title,
      message: params.message,
      metadata: params.metadata
    }
  });

  if (params.email) {
    await sendEmail(params.email);
  }

  return notification;
}
