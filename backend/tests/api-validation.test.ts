import assert from "node:assert/strict";
import { test } from "node:test";
import { NextFunction, Request, Response } from "express";
import { currencyCodeSchema } from "../src/utils/validation.js";
import { errorHandler } from "../src/middleware/error.js";
import { paginationQuerySchema } from "../src/utils/pagination.js";
import { escapeCsv } from "../src/routes/analyticsRoutes.js";
import { clientUpdateSchema } from "../src/routes/clientRoutes.js";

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

test("list pagination defaults and rejects values outside the supported bounds", () => {
  assert.deepEqual(paginationQuerySchema.parse({}), { page: 1, pageSize: 50 });
  assert.deepEqual(paginationQuerySchema.parse({ page: "3", pageSize: "25" }), { page: 3, pageSize: 25 });
  assert.throws(() => paginationQuerySchema.parse({ page: "0" }));
  assert.throws(() => paginationQuerySchema.parse({ pageSize: "101" }));
});

test("CSV export neutralizes spreadsheet formula prefixes", () => {
  assert.equal(escapeCsv("=HYPERLINK(\"https://example.test\")"), "\"'=HYPERLINK(\"\"https://example.test\"\")\"");
  assert.equal(escapeCsv("+SUM(1,2)"), "\"'+SUM(1,2)\"");
  assert.equal(escapeCsv("=-1+2"), "'=-1+2");
  assert.equal(escapeCsv("@SUM(1,2)"), "\"'@SUM(1,2)\"");
  assert.equal(escapeCsv("Normal Company"), "Normal Company");
  assert.equal(escapeCsv(12345), "12345");
});

test("client updates validate and normalize editable fields", () => {
  assert.deepEqual(
    clientUpdateSchema.parse({
      name: "  Acme Updated  ",
      email: "  Billing@Example.COM ",
      company: null
    }),
    {
      name: "Acme Updated",
      email: "billing@example.com",
      company: null
    }
  );
  assert.throws(() => clientUpdateSchema.parse({}));
  assert.throws(() => clientUpdateSchema.parse({ email: "not-an-email" }));
});
