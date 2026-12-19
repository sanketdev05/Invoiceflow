import { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { logger } from "../utils/logger.js";
import { BillingUnavailableError } from "../billing/types.js";

type HttpError = Error & { status?: number; statusCode?: number };

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) {
    logger.error("request_error_after_headers", { error: err instanceof Error ? err.message : String(err) });
    return;
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      message: "Invalid request",
      issues: err.issues.map(({ path, message }) => ({ path, message }))
    });
  }

  if (err instanceof BillingUnavailableError) {
    return res.status(err.statusCode).json({ message: err.message });
  }

  logger.error("request_error", { error: err instanceof Error ? err.message : String(err) });

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      return res.status(409).json({ message: "A record with the requested identifier already exists." });
    }
    if (err.code === "P2025") {
      return res.status(404).json({ message: "The requested resource was not found." });
    }
  }

  const error = err instanceof Error ? err as HttpError : undefined;
  const status = typeof error?.statusCode === "number"
    ? error.statusCode
    : typeof error?.status === "number"
      ? error.status
      : 500;
  const message = status >= 500
    ? "Internal server error"
    : err instanceof Error
      ? err.message
      : "Request failed";

  res.status(status).json({ message });
}
