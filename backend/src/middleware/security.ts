import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { NextFunction, Request, RequestHandler, Response } from "express";
import { env } from "../config/env.js";

const csrfCookieName = "invoiceflow_csrf";

export function securityHeaders(): RequestHandler {
  return (_req, res, next) => {
    res.setHeader("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    if (env.nodeEnv === "production" || env.nodeEnv === "staging") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  };
}

export function setDownloadCacheHeaders(res: Response) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
}

function signedToken() {
  const nonce = randomBytes(32).toString("base64url");
  const signature = createHmac("sha256", env.jwtSecret).update(nonce).digest("base64url");
  return `${nonce}.${signature}`;
}

export function csrfTokenResponse(_req: Request, res: Response) {
  const token = signedToken();
  res.cookie(csrfCookieName, token, {
    httpOnly: false,
    secure: env.nodeEnv === "production" || env.nodeEnv === "staging",
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/"
  });
  res.json({ csrfToken: token });
}

function validSignedToken(token: string) {
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [nonce, signature] = parts;
  if (!nonce || !signature) return false;
  const expected = createHmac("sha256", env.jwtSecret).update(nonce).digest("base64url");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export function csrfProtection(): RequestHandler {
  return (req, res, next) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    if (req.path.startsWith("/api/webhooks/")) return next();

    const origin = req.get("origin");
    if (origin) {
      try {
        if (new URL(origin).origin !== new URL(env.clientUrl).origin) {
          return res.status(403).json({ message: "Invalid request origin" });
        }
      } catch {
        return res.status(403).json({ message: "Invalid request origin" });
      }
    }

    const cookieToken = req.cookies?.[csrfCookieName];
    const headerToken = req.get("X-CSRF-Token");
    if (
      typeof cookieToken !== "string"
      || typeof headerToken !== "string"
      || cookieToken !== headerToken
      || !validSignedToken(headerToken)
    ) {
      return res.status(403).json({ message: "Invalid or missing CSRF token" });
    }
    return next();
  };
}
