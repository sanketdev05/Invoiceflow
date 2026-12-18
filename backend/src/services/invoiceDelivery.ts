import { createHash } from "node:crypto";
import PDFDocument from "pdfkit";
import { logger } from "../utils/logger.js";

export type InvoiceDocumentData = {
  number: string;
  amountCents: number;
  currency: string;
  issuedAt: Date;
  dueDate: Date | null;
  notes: string | null;
  client: { name: string; email: string; company: string | null };
  workspace: { name: string };
};

export type InvoiceEmailPayload = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  attachments: { filename: string; content: string }[];
};

function formatAmount(amountCents: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase()
    }).format(amountCents / 100);
  } catch {
    return `${currency.toUpperCase()} ${(amountCents / 100).toFixed(2)}`;
  }
}

function formatDate(value: Date | null) {
  return value
    ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(value)
    : "Not set";
}

export function renderInvoicePdf(invoice: InvoiceDocumentData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({
      size: "A4",
      margin: 48,
      info: { Creator: "InvoiceFlow", CreationDate: invoice.issuedAt, ModDate: invoice.issuedAt }
    });
    const chunks: Buffer[] = [];

    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);

    document.fillColor("#172b4d").font("Helvetica-Bold").fontSize(24).text("InvoiceFlow");
    document.fillColor("#475467").font("Helvetica").fontSize(10).text(invoice.workspace.name);
    document.fillColor("#172b4d").font("Helvetica-Bold").fontSize(20)
      .text("INVOICE", 340, 48, { width: 207, align: "right" });
    document.fillColor("#475467").font("Helvetica").fontSize(10)
      .text(invoice.number, 340, 76, { width: 207, align: "right" });

    document.moveDown(3);
    const detailsTop = document.y;
    document.font("Helvetica-Bold").fontSize(10).fillColor("#667085").text("BILL TO", 48, detailsTop);
    document.font("Helvetica-Bold").fontSize(12).fillColor("#172b4d").text(invoice.client.name, 48, detailsTop + 16);
    document.font("Helvetica").fontSize(10).fillColor("#475467")
      .text(invoice.client.company || invoice.client.email, 48, detailsTop + 34, { width: 230 });
    if (invoice.client.company) {
      document.text(invoice.client.email, 48, detailsTop + 49, { width: 230 });
    }

    document.font("Helvetica-Bold").fontSize(10).fillColor("#667085").text("ISSUED", 340, detailsTop);
    document.font("Helvetica").fontSize(10).fillColor("#172b4d").text(formatDate(invoice.issuedAt), 340, detailsTop + 16);
    document.font("Helvetica-Bold").fontSize(10).fillColor("#667085").text("DUE DATE", 440, detailsTop);
    document.font("Helvetica").fontSize(10).fillColor("#172b4d").text(formatDate(invoice.dueDate), 440, detailsTop + 16, { width: 107 });

    const tableTop = detailsTop + 96;
    document.moveTo(48, tableTop).lineTo(547, tableTop).strokeColor("#d0d5dd").stroke();
    document.font("Helvetica-Bold").fontSize(10).fillColor("#667085")
      .text("DESCRIPTION", 48, tableTop + 14)
      .text("AMOUNT", 390, tableTop + 14, { width: 157, align: "right" });
    document.moveTo(48, tableTop + 38).lineTo(547, tableTop + 38).strokeColor("#d0d5dd").stroke();
    document.font("Helvetica").fontSize(11).fillColor("#172b4d")
      .text(invoice.notes || "Invoice total", 48, tableTop + 53, { width: 320 })
      .text(formatAmount(invoice.amountCents, invoice.currency), 390, tableTop + 53, { width: 157, align: "right" });
    document.moveTo(48, tableTop + 84).lineTo(547, tableTop + 84).strokeColor("#d0d5dd").stroke();
    document.font("Helvetica-Bold").fontSize(12).fillColor("#172b4d")
      .text("TOTAL DUE", 300, tableTop + 101, { width: 110, align: "right" })
      .text(formatAmount(invoice.amountCents, invoice.currency), 415, tableTop + 101, { width: 132, align: "right" });

    document.font("Helvetica").fontSize(9).fillColor("#667085")
      .text("Thank you for your business.", 48, 760, { width: 499, align: "center" });
    document.end();
  });
}

export class InvoiceEmailError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "InvoiceEmailError";
  }
}

type ResendResponse = { id?: string; message?: string };

export function prepareInvoiceEmail(input: {
  from: string;
  to: string;
  invoiceNumber: string;
  workspaceName: string;
  pdf: Buffer;
}) {
  const payload: InvoiceEmailPayload = {
    from: input.from,
    to: [input.to],
    subject: `Invoice ${input.invoiceNumber} from ${input.workspaceName}`,
    text: `Please find invoice ${input.invoiceNumber} attached as a PDF.`,
    attachments: [{
      filename: `${input.invoiceNumber}.pdf`,
      content: input.pdf.toString("base64")
    }]
  };
  const requestHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return { payload, requestHash };
}

export async function deliverInvoiceEmail(
  input: {
    apiKey: string;
    idempotencyKey: string;
    payload: InvoiceEmailPayload;
  },
  fetcher: typeof fetch = fetch
): Promise<string> {
  let response: Response;
  try {
    response = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.idempotencyKey
      },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify(input.payload)
    });
  } catch (error) {
    logger.error("resend_request_failed", { error: error instanceof Error ? error.message : String(error) });
    throw new InvoiceEmailError("Could not confirm the email service response. Retry this same send request.", true);
  }

  let responseText: string;
  try {
    responseText = await response.text();
  } catch (error) {
    logger.error("resend_response_read_failed", { error: error instanceof Error ? error.message : String(error) });
    throw new InvoiceEmailError("Could not confirm the email service response. Retry this same send request.", true);
  }
  let result: ResendResponse = {};
  if (responseText) {
    try {
      result = JSON.parse(responseText) as ResendResponse;
    } catch {
      result = {};
    }
  }
  if (!response.ok) {
    const retryable = response.status === 409 || response.status === 429 || response.status >= 500;
    throw new InvoiceEmailError(
      result.message || "The email service rejected the invoice. Check the Resend sender configuration.",
      retryable
    );
  }
  if (!result.id) {
    throw new InvoiceEmailError("The email service response did not include a message ID. Retry this same send request.", true);
  }
  return result.id;
}
