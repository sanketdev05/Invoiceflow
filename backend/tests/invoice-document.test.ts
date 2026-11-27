import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deliverInvoiceEmail,
  InvoiceEmailError,
  prepareInvoiceEmail,
  renderInvoicePdf
} from "../src/services/invoiceDelivery.js";

const invoice = {
  number: "INV-1234ABCD",
  amountCents: 12500,
  currency: "usd",
  issuedAt: new Date("2026-01-15T12:00:00.000Z"),
  dueDate: new Date("2026-02-15T12:00:00.000Z"),
  notes: "Design work",
  client: { name: "Example Client", email: "client@example.test", company: "Example Co." },
  workspace: { name: "InvoiceFlow Studio" }
};

test("renders a PDF invoice document", async () => {
  const pdf = await renderInvoicePdf(invoice);
  const retryPdf = await renderInvoicePdf(invoice);
  const firstHash = prepareInvoiceEmail({
    from: "InvoiceFlow <billing@example.test>",
    to: "client@example.test",
    invoiceNumber: invoice.number,
    workspaceName: invoice.workspace.name,
    pdf
  }).requestHash;
  const retryHash = prepareInvoiceEmail({
    from: "InvoiceFlow <billing@example.test>",
    to: "client@example.test",
    invoiceNumber: invoice.number,
    workspaceName: invoice.workspace.name,
    pdf: retryPdf
  }).requestHash;
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.match(pdf.toString("latin1"), /%%EOF/);
  assert.deepEqual(retryPdf, pdf);
  assert.equal(retryHash, firstHash);
});

test("sends a PDF attachment through the Resend API", async () => {
  const pdf = Buffer.from("%PDF-test");
  const { payload, requestHash } = prepareInvoiceEmail({
    from: "InvoiceFlow <billing@example.test>",
    to: "client@example.test",
    invoiceNumber: "INV-1234ABCD",
    workspaceName: "InvoiceFlow Studio",
    pdf
  });
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const messageId = await deliverInvoiceEmail({
    apiKey: "test-key",
    idempotencyKey: "delivery-attempt-123",
    payload
  }, async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify({ id: "email_123" }), { status: 200 });
  });

  assert.equal(requestUrl, "https://api.resend.com/emails");
  assert.equal(messageId, "email_123");
  assert.equal(new Headers(requestInit?.headers).get("authorization"), "Bearer test-key");
  assert.equal(new Headers(requestInit?.headers).get("idempotency-key"), "delivery-attempt-123");
  assert.equal(requestHash.length, 64);
  const body = JSON.parse(String(requestInit?.body)) as {
    to: string[];
    attachments: { filename: string; content: string }[];
  };
  assert.deepEqual(body.to, ["client@example.test"]);
  assert.equal(body.attachments[0].filename, "INV-1234ABCD.pdf");
  assert.equal(body.attachments[0].content, pdf.toString("base64"));
});

test("reports Resend delivery errors", async () => {
  const { payload } = prepareInvoiceEmail({
    from: "InvoiceFlow <billing@example.test>",
    to: "client@example.test",
    invoiceNumber: "INV-1234ABCD",
    workspaceName: "InvoiceFlow Studio",
    pdf: Buffer.from("%PDF-test")
  });
  await assert.rejects(
    deliverInvoiceEmail({
      apiKey: "test-key",
      idempotencyKey: "delivery-attempt-123",
      payload
    }, async () => new Response(JSON.stringify({ message: "Sender is not verified" }), { status: 422 })),
    /Sender is not verified/
  );
});

test("classifies Resend rejections separately from ambiguous responses", async () => {
  const { payload } = prepareInvoiceEmail({
    from: "InvoiceFlow <billing@example.test>",
    to: "client@example.test",
    invoiceNumber: "INV-1234ABCD",
    workspaceName: "InvoiceFlow Studio",
    pdf: Buffer.from("%PDF-test")
  });
  const input = {
    apiKey: "test-key",
    idempotencyKey: "delivery-attempt-123",
    payload
  };

  await assert.rejects(
    deliverInvoiceEmail(input, async () => new Response(JSON.stringify({ message: "Invalid sender" }), { status: 422 })),
    (error: Error) => error instanceof InvoiceEmailError && !error.retryable
  );
  await assert.rejects(
    deliverInvoiceEmail(input, async () => new Response("temporary outage", { status: 503 })),
    (error: Error) => error instanceof InvoiceEmailError && error.retryable
  );
});
