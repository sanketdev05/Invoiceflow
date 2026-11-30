import assert from "node:assert/strict";
import { test } from "node:test";
import { NextFunction, Request, Response } from "express";
import { currencyCodeSchema } from "../src/utils/validation.js";
import { errorHandler } from "../src/middleware/error.js";

test("shared error handler returns structured client errors for Zod failures", () => {
  const parsed = currencyCodeSchema.safeParse("ZZZ");
  assert.equal(parsed.success, false);
  if (parsed.success) return;

  const response = {
    headersSent: false,
    statusCode: 0,
    body: undefined as unknown,
    status(statusCode: number) {
      this.statusCode = statusCode;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    }
  };

  errorHandler(parsed.error, {} as Request, response as unknown as Response, (() => undefined) as NextFunction);

  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.body, {
    message: "Invalid request",
    issues: [{ path: [], message: "Currency must be a supported ISO 4217 code." }]
  });
});

test("currency validation accepts supported ISO 4217 codes and normalizes case", () => {
  assert.equal(currencyCodeSchema.parse(" eur "), "EUR");
  assert.throws(() => currencyCodeSchema.parse("US"));
  assert.throws(() => currencyCodeSchema.parse("ZZZ"));
});
