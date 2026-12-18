import assert from "node:assert/strict";
import { test } from "node:test";
import {
  prepareInvoiceEmail,
  renderInvoicePdf
} from "../src/services/invoiceDelivery.js";
import {
  buildMimeMessage,
  deliverGmailMessage,
  GmailConnectionError
} from "../src/services/gmailService.js";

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

test("sends a PDF MIME attachment through the Gmail API", async () => {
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
  const rawMime = buildMimeMessage({
    from: "sender@example.test",
    to: payload.to[0],
    subject: payload.subject,
    text: payload.text,
    filename: payload.attachments[0].filename,
    pdf
  });
  const messageId = await deliverGmailMessage("test-access-token", rawMime, async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify({ id: "gmail-message-123" }), { status: 200 });
  });

  assert.equal(requestUrl, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
  assert.equal(messageId, "gmail-message-123");
  assert.equal(new Headers(requestInit?.headers).get("authorization"), "Bearer test-access-token");
  assert.equal(requestHash.length, 64);
  const body = JSON.parse(String(requestInit?.body)) as { raw: string };
  const decodedMime = Buffer.from(body.raw, "base64url").toString("utf8");
  assert.match(decodedMime, /To: client@example\.test/);
  assert.match(decodedMime, /INV-1234ABCD\.pdf/);
  assert.match(decodedMime, /JVBERi10ZXN0/);
});

test("reports Gmail delivery errors", async () => {
  const { payload } = prepareInvoiceEmail({
    from: "InvoiceFlow <billing@example.test>",
    to: "client@example.test",
    invoiceNumber: "INV-1234ABCD",
    workspaceName: "InvoiceFlow Studio",
    pdf: Buffer.from("%PDF-test")
  });
  await assert.rejects(
    deliverGmailMessage(
      "test-access-token",
      buildMimeMessage({
        from: "sender@example.test",
        to: payload.to[0],
        subject: payload.subject,
        text: payload.text,
        filename: payload.attachments[0].filename,
        pdf: Buffer.from("%PDF-test")
      }),
      async () => new Response(JSON.stringify({ error: { message: "Invalid sender" } }), { status: 400 })
    ),
    /Invalid sender/
  );
});

test("classifies Gmail rejections separately from ambiguous responses", async () => {
  const { payload } = prepareInvoiceEmail({
    from: "InvoiceFlow <billing@example.test>",
    to: "client@example.test",
    invoiceNumber: "INV-1234ABCD",
    workspaceName: "InvoiceFlow Studio",
    pdf: Buffer.from("%PDF-test")
  });
  const rawMime = buildMimeMessage({
    from: "sender@example.test",
    to: payload.to[0],
    subject: payload.subject,
    text: payload.text,
    filename: payload.attachments[0].filename,
    pdf: Buffer.from("%PDF-test")
  });

  await assert.rejects(
    deliverGmailMessage("test-access-token", rawMime, async () => new Response(
      JSON.stringify({ error: { message: "Invalid sender" } }),
      { status: 400 }
    )),
    (error: Error) => error instanceof GmailConnectionError && !error.retryable
  );
  await assert.rejects(
    deliverGmailMessage("test-access-token", rawMime, async () => new Response("temporary outage", { status: 503 })),
    (error: Error) => error instanceof GmailConnectionError && error.retryable
  );
});
