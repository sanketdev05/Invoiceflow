import { FormEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, getCsrfToken } from "../api/client";
import { formatDateOnly, formatMoney } from "../utils/format";
import { PaginationControls, PaginationInfo } from "../components/PaginationControls";
import ConfirmationDialog from "../components/ConfirmationDialog";

type Client = { id: string; name: string; email: string };
type Invoice = {
  id: string;
  number: string;
  amountCents: number;
  currency: string;
  status: string;
  dueDate: string | null;
  client: Client;
};

export default function InvoicesPage() {
  const invoiceCreationKeyRef = useRef("");
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const [clients, setClients] = useState<Client[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoicePagination, setInvoicePagination] = useState<PaginationInfo>({
    page: 1,
    pageSize: 50,
    totalItems: 0,
    totalPages: 0,
    hasPreviousPage: false,
    hasNextPage: false
  });
  const [clientPagination, setClientPagination] = useState<PaginationInfo>({
    page: 1,
    pageSize: 50,
    totalItems: 0,
    totalPages: 0,
    hasPreviousPage: false,
    hasNextPage: false
  });
  const [invoiceStats, setInvoiceStats] = useState({ totalInvoices: 0, overdueInvoices: 0 });
  const [clientSearchInput, setClientSearchInput] = useState("");
  const [clientSearch, setClientSearch] = useState("");
  const [clientId, setClientId] = useState("");
  const [amount, setAmount] = useState("100");
  const [dueDate, setDueDate] = useState("");
  const [editingInvoiceId, setEditingInvoiceId] = useState("");
  const [dueDateDraft, setDueDateDraft] = useState("");
  const [savingDueDateId, setSavingDueDateId] = useState("");
  const resetInvoiceCreationKey = () => {
    invoiceCreationKeyRef.current = "";
  };
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState<
    | { kind: "send"; invoice: Invoice; description: string }
    | { kind: "markPaid"; invoice: Invoice }
    | null
  >(null);

  const load = async (
    invoicePage = invoicePagination.page,
    clientPage = clientPagination.page,
    clientSearchValue = clientSearch
  ) => {
    try {
      const clientQuery = new URLSearchParams({ page: String(clientPage), pageSize: String(clientPagination.pageSize) });
      if (clientSearchValue) clientQuery.set("search", clientSearchValue);
      const invoiceQuery = new URLSearchParams({ page: String(invoicePage), pageSize: String(invoicePagination.pageSize) });
      const [clientResponse, invoiceResponse] = await Promise.all([
        api<{ clients: Client[]; pagination: PaginationInfo }>(`/api/clients?${clientQuery}`),
        api<{ invoices: Invoice[]; pagination: PaginationInfo; stats: typeof invoiceStats }>(`/api/invoices?${invoiceQuery}`)
      ]);
      setClients(clientResponse.clients);
      setClientPagination(clientResponse.pagination);
      setClientSearch(clientSearchValue);
      setInvoices(invoiceResponse.invoices);
      setInvoicePagination(invoiceResponse.pagination);
      setInvoiceStats(invoiceResponse.stats);
      setClientId((current) => (
        clientResponse.clients.some((client) => client.id === current)
          ? current
          : clientResponse.clients[0]?.id || ""
      ));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoices");
    }
  };

  useEffect(() => { void load(); }, []);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (creatingInvoice) return;
    setError("");
    setMessage("");
    setCreatingInvoice(true);
    if (!invoiceCreationKeyRef.current) invoiceCreationKeyRef.current = crypto.randomUUID();
    const csrfToken = await getCsrfToken();
    try {
      const response = await fetch("/api/invoices", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          "Idempotency-Key": invoiceCreationKeyRef.current
        },
        body: JSON.stringify({
          clientId,
          amountCents: Math.round(Number(amount) * 100),
          currency: "usd",
          ...(dueDate ? { dueDate } : {})
        })
      });
      if (!response.ok) throw new Error((await response.json())?.message || "Failed to create invoice");
      setMessage("Invoice created.");
      invoiceCreationKeyRef.current = "";
      setDueDate("");
      await load(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create invoice");
    } finally {
      setCreatingInvoice(false);
    }
  };

  const action = async (path: string) => {
    setError("");
    setMessage("");
    try {
      const response = await api<{ message?: string }>(path, { method: "POST" });
      setMessage(response.message || "Action completed.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    }
  };

  const sendInvoice = async (invoice: Invoice) => {
    if (!invoice.client.email) {
      setError("Add an email address to this client before sending the invoice.");
      return;
    }
    const storageKey = `invoiceflow:invoice-send:${invoice.id}`;
    let previousKey: string | null;
    try {
      previousKey = localStorage.getItem(storageKey);
    } catch {
      setError("Browser storage is unavailable, so this send cannot be retried safely.");
      return;
    }
    const prompt = previousKey
      ? `Retry the pending send for ${invoice.number} to ${invoice.client.email}? The same request key will be reused.`
      : `Send ${invoice.number} to ${invoice.client.email} with the invoice PDF attached?`;
    setConfirmation({ kind: "send", invoice, description: prompt });
  };

  const confirmSendInvoice = async (invoice: Invoice) => {
    setError("");
    setMessage("");
    const storageKey = `invoiceflow:invoice-send:${invoice.id}`;
    try {
      const previousKey = localStorage.getItem(storageKey);
      const idempotencyKey = previousKey || crypto.randomUUID();
      if (!previousKey) localStorage.setItem(storageKey, idempotencyKey);
      const csrfToken = await getCsrfToken();
      const response = await fetch(`/api/invoices/${invoice.id}/send`, {
        method: "POST",
        credentials: "include",
        headers: { "Idempotency-Key": idempotencyKey, "X-CSRF-Token": csrfToken }
      });
      const result = await response.json() as {
        message?: string;
        deliveryStatus?: string;
        retryKey?: string;
        reconciliationRequired?: boolean;
      };
      if (result.retryKey) localStorage.setItem(storageKey, result.retryKey);
      if (!response.ok) {
        if (result.deliveryStatus === "FAILED") localStorage.removeItem(storageKey);
        if (result.reconciliationRequired) {
          setError(result.message || "Gmail response was uncertain. Reconcile this send before trying again.");
          await load();
          return;
        }
        throw new Error(result.message || `Request failed: ${response.status}`);
      }
      if (result.deliveryStatus === "ACCEPTED") {
        localStorage.removeItem(storageKey);
        setMessage(result.message || "Invoice email accepted by Gmail.");
        await load();
      } else {
        setMessage(result.message || "Invoice email is still processing. Retry this same send request shortly.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invoice email could not be confirmed");
    }
  };

  const downloadPdf = async (invoice: Invoice) => {
    setError("");
    setMessage("");
    try {
      const csrfToken = await getCsrfToken();
      const response = await fetch(`/api/invoices/${invoice.id}/pdf`, {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": csrfToken }
      });
      if (!response.ok) {
        const result = await response.json() as { message?: string };
        throw new Error(result.message || `Request failed: ${response.status}`);
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${invoice.number}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`Downloaded ${invoice.number}.pdf.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download invoice PDF");
    }
  };

  const startDueDateEdit = (invoice: Invoice) => {
    setEditingInvoiceId(invoice.id);
    setDueDateDraft(invoice.dueDate ? new Date(invoice.dueDate).toISOString().slice(0, 10) : "");
    setError("");
    setMessage("");
  };

  const saveDueDate = async (invoiceId: string) => {
    setSavingDueDateId(invoiceId);
    setError("");
    setMessage("");
    try {
      await api(`/api/invoices/${invoiceId}`, {
        method: "PATCH",
        body: JSON.stringify({ dueDate: dueDateDraft || null })
      });
      setEditingInvoiceId("");
      setMessage("Due date updated.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update due date");
    } finally {
      setSavingDueDateId("");
    }
  };

  const dueDateControl = (invoice: Invoice) => {
    if (editingInvoiceId === invoice.id) {
      return (
        <div className="due-date-editor">
          <input
            type="date"
            aria-label={`Due date for ${invoice.number}`}
            value={dueDateDraft}
            onChange={(event) => setDueDateDraft(event.target.value)}
          />
          <button className="btn secondary" onClick={() => void saveDueDate(invoice.id)} disabled={savingDueDateId === invoice.id}>
            {savingDueDateId === invoice.id ? "Saving..." : "Save"}
          </button>
          <button className="btn secondary" onClick={() => setEditingInvoiceId("")} disabled={savingDueDateId === invoice.id}>Cancel</button>
        </div>
      );
    }
    return (
      <div className="due-date-value">
        <span>{formatDateOnly(invoice.dueDate, "No due date")}</span>
        {invoice.status !== "PAID" && invoice.status !== "VOID" && (
          <button className="text-button" onClick={() => startDueDateEdit(invoice)}>Edit</button>
        )}
      </div>
    );
  };

  const markPaid = async (invoice: Invoice) => {
    setConfirmation({ kind: "markPaid", invoice });
  };

  return (
    <div className="stack page-stack">
      <ConfirmationDialog
        open={confirmation !== null}
        title={confirmation?.kind === "send" ? "Send invoice email?" : "Record invoice as paid?"}
        description={confirmation?.kind === "send"
          ? confirmation.description
          : "Record this invoice as paid? This will not collect payment."}
        confirmLabel={confirmation?.kind === "send" ? "Send invoice" : "Mark paid"}
        destructive={confirmation?.kind === "markPaid"}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => {
          if (!confirmation) return;
          const confirmed = confirmation;
          setConfirmation(null);
          if (confirmed.kind === "send") void confirmSendInvoice(confirmed.invoice);
          else void action(`/api/invoices/${confirmed.invoice.id}/mark-paid`);
        }}
      />
      <header className="page-heading">
        <div><h2>Invoices</h2><p className="muted">Create, review, and follow up on client invoices.</p></div>
      </header>
      <div className="grid grid-2">
        <section className="card stack">
          <div><h3>Create invoice</h3><p className="muted">Choose a client and enter the amount to bill.</p></div>
          {error && <div className="notice error" role="alert">{error}</div>}
          {message && <div className="notice" role="status">{message}</div>}
          {clients.length === 0 ? (
            <div className="empty-state">
              <p>Add a client before creating an invoice.</p>
              <Link className="btn" to="/clients">Add your first client</Link>
            </div>
          ) : (
            <form className="stack" onSubmit={(event) => void create(event)}>
              <label className="field">
                <span>Find a client</span>
                <input
                  type="search"
                  value={clientSearchInput}
                  onChange={(event) => setClientSearchInput(event.target.value)}
                  placeholder="Search by name, email, or company"
                />
              </label>
              <button
                type="button"
                className="btn secondary"
                onClick={() => void load(invoicePagination.page, 1, clientSearchInput)}
              >
                Search clients
              </button>
              {clientSearch && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setClientSearchInput("");
                    void load(invoicePagination.page, 1, "");
                  }}
                >
                  Clear search
                </button>
              )}
              <label className="field">
                <span>Client</span>
                <select value={clientId} onChange={(event) => { resetInvoiceCreationKey(); setClientId(event.target.value); }} required>
                  {clients.length === 0
                    ? <option value="">No matching clients</option>
                    : clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
                </select>
              </label>
              <PaginationControls
                pagination={clientPagination}
                label="matching clients"
                onPageChange={(page) => void load(invoicePagination.page, page)}
              />
              <label className="field"><span>Amount (USD)</span><input type="number" min="1" step="1" value={amount} onChange={(event) => { resetInvoiceCreationKey(); setAmount(event.target.value); }} required /></label>
              <label className="field"><span>Due date <span className="muted">(optional)</span></span><input type="date" value={dueDate} onChange={(event) => { resetInvoiceCreationKey(); setDueDate(event.target.value); }} /></label>
              <button className="btn" disabled={!clientId || creatingInvoice}>{creatingInvoice ? "Creating..." : "Create invoice"}</button>
            </form>
          )}
          <details className="demo-details">
            <summary>About payment actions</summary>
            <p className="muted">Mark paid records that you received payment; it does not collect money. Email delivery requires a Gmail account connected in Settings.</p>
          </details>
        </section>
        <section className="card stack">
          <div><h3>Invoice overview</h3><p className="muted">Invoices are scoped to this workspace.</p></div>
          <div className="invoice-overview-stats">
            <div><strong>{invoiceStats.totalInvoices}</strong><span className="muted">Total invoices</span></div>
            <div><strong>{invoiceStats.overdueInvoices}</strong><span className="muted">Overdue</span></div>
          </div>
        </section>
      </div>

      <section className="card stack">
        <div className="section-heading"><div><h3>All invoices</h3><p className="muted">The latest status and due date for each invoice.</p></div></div>
        <div className="table-wrap invoice-table-wrap">
          <table className="table">
            <thead><tr><th>Invoice</th><th>Client</th><th>Due date</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td className="invoice-number">{invoice.number}</td>
                  <td>{invoice.client?.name}</td>
                  <td>{dueDateControl(invoice)}</td>
                  <td>{formatMoney(invoice.amountCents, invoice.currency)}</td>
                  <td><span className={`badge ${invoice.status.toLowerCase()}`}>{invoice.status}</span></td>
                  <td className="invoice-actions">
                    {invoice.status !== "PAID" && invoice.status !== "VOID" && (
                      <button className="btn secondary" onClick={() => void sendInvoice(invoice)}>Send</button>
                    )}
                    {(invoice.status === "SENT" || invoice.status === "OVERDUE") && (
                      <button className="btn secondary" onClick={() => void markPaid(invoice)}>Mark paid</button>
                    )}
                    <button className="btn secondary" onClick={() => void downloadPdf(invoice)}>PDF</button>
                  </td>
                </tr>
              ))}
              {invoices.length === 0 && <tr><td colSpan={6} className="muted">No invoices yet. Create your first invoice above.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="invoice-mobile-list">
          {invoices.map((invoice) => (
            <article className="invoice-mobile-card" key={invoice.id}>
              <div className="invoice-mobile-heading"><strong>{invoice.number}</strong><span className={`badge ${invoice.status.toLowerCase()}`}>{invoice.status}</span></div>
              <strong>{invoice.client?.name}</strong>
              <div className="invoice-mobile-meta"><div>Due {dueDateControl(invoice)}</div><strong>{formatMoney(invoice.amountCents, invoice.currency)}</strong></div>
              <div className="row invoice-mobile-actions">
                {invoice.status !== "PAID" && invoice.status !== "VOID" && (
                  <button className="btn secondary" onClick={() => void sendInvoice(invoice)}>Send</button>
                )}
                {(invoice.status === "SENT" || invoice.status === "OVERDUE") && (
                  <button className="btn secondary" onClick={() => void markPaid(invoice)}>Mark paid</button>
                )}
                <button className="btn secondary" onClick={() => void downloadPdf(invoice)}>PDF</button>
              </div>
            </article>
          ))}
          {invoices.length === 0 && <div className="empty-state">Your invoices will appear here after you create one.</div>}
        </div>
        <PaginationControls
          pagination={invoicePagination}
          label="invoices"
          onPageChange={(page) => void load(page)}
        />
      </section>
    </div>
  );
}
