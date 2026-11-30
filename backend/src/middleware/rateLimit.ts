import { createHash } from "node:crypto";
import { RequestHandler } from "express";
import { prisma } from "../lib/prisma.js";

const cleanupIntervalMs = 60 * 60 * 1000;
const retentionMs = 24 * 60 * 60 * 1000;
let lastCleanupAt = 0;

interface RateLimitOptions {
  scope: string;
  limit: number;
  windowMs: number;
}

async function removeExpiredBuckets(now: Date) {
  if (now.getTime() - lastCleanupAt < cleanupIntervalMs) return;

  await prisma.rateLimitBucket.deleteMany({
    where: { windowStart: { lt: new Date(now.getTime() - retentionMs) } }
  });
  lastCleanupAt = now.getTime();
}

export function createRateLimit(options: RateLimitOptions): RequestHandler {
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.windowMs < 1) {
    throw new Error("Rate limit configuration must use a positive limit and window.");
  }

  return async (req, res, next) => {
    const now = new Date();
    await removeExpiredBuckets(now);

    const windowStart = new Date(Math.floor(now.getTime() / options.windowMs) * options.windowMs);
    const clientIp = req.ip ?? req.socket.remoteAddress;
    if (!clientIp) throw new Error("Could not determine the request IP for rate limiting.");
    const clientKey = createHash("sha256").update(clientIp).digest("hex");
    const bucket = await prisma.rateLimitBucket.upsert({
      where: {
        scope_clientKey_windowStart: {
          scope: options.scope,
          clientKey,
          windowStart
        }
      },
      create: {
        scope: options.scope,
        clientKey,
        windowStart,
        count: 1
      },
      update: { count: { increment: 1 } }
    });

    if (bucket.count > options.limit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((windowStart.getTime() + options.windowMs - now.getTime()) / 1000)
      );
      res.setHeader("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({ message: "Too many requests. Please try again later." });
    }

    return next();
  };
}
