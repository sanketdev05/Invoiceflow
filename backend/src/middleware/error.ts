import { NextFunction, Request, Response } from "express";

type HttpError = Error & { status?: number; statusCode?: number };

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  console.error(err);
  if (res.headersSent) return;

  const error = err as HttpError;
  const status = typeof error.statusCode === "number"
    ? error.statusCode
    : typeof error.status === "number"
      ? error.status
      : 500;
  const message = status >= 500
    ? "Internal server error"
    : err instanceof Error
      ? err.message
      : "Request failed";

  res.status(status).json({ message });
}
