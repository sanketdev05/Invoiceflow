import { randomUUID } from "node:crypto";
import { NextFunction, Request, Response } from "express";

export interface StructuredRequest extends Request {
  requestId?: string;
}

function write(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown> = {}) {
  const entry = { level, event, timestamp: new Date().toISOString(), ...fields };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = { info: (event: string, fields?: Record<string, unknown>) => write("info", event, fields), warn: (event: string, fields?: Record<string, unknown>) => write("warn", event, fields), error: (event: string, fields?: Record<string, unknown>) => write("error", event, fields) };

export function requestLogger(req: StructuredRequest, res: Response, next: NextFunction) {
  const supplied = req.get("x-request-id");
  const requestId = supplied && supplied.length <= 128 ? supplied : randomUUID();
  req.requestId = requestId;
  res.setHeader("X-Request-ID", requestId);
  const startedAt = process.hrtime.bigint();
  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    logger.info("http_request_completed", {
      requestId,
      method: req.method,
      path: req.originalUrl.split("?")[0],
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100
    });
  });
  next();
}
