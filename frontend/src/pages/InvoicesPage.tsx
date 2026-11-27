import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { formatDate, formatMoney } from "../utils/format";

type Client = { id: string; name: string };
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
  const [clients, setClients] = useState<Client[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [clientId, setClientId] = useState("");
  const [amount, setAmount] = useState("100");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = async () => {
    try {
      const [clientResponse, invoiceResponse] = await Promise.all([
        api<{ clients: Client[] }>("/api/clients"),
        api<{ invoices: Invoice[] }>("/api/invoices")
      ]);
      setClients(clientResponse.clients || []);
      setInvoices(invoiceResponse.invoices || []);
      setClientId((current) => current || clientResponse.clients?.[0]?.id || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoices");
    }
  };

  useEffect(() => { void load(); }, []);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      await api("/api/invoices", {
        method: "POST",
        body: JSON.stringify({ clientId, amountCents: Math.round(Number(amount) * 100), currency: "usd" })
      });
      setMessage("Invoice created.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create invoice");
    }
  };

  const action = async (id: string, path: string) => {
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

  const markPaid = async (id: string) => {
    if (!window.confirm("Record this invoice as paid? This will not collect payment.")) return;
    await action(id, `/api/invoices/${id}/mark-paid`);
  };

  return (
    <div className="stack page-stack">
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
                <span>Client</span>
                <select value={clientId} onChange={(event) => setClientId(event.target.value)} required>
                  {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
                </select>
              </label>
              <label className="field"><span>Amount (USD)</span><input type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
              <button className="btn" disabled={!clientId}>Create invoice</button>
            </form>
          )}
          <details className="demo-details">
            <summary>About demo actions</summary>
            <p className="muted">Mark paid records that you received payment; it does not collect money. Email delivery and PDF generation remain stubbed in this MVP.</p>
          </details>
        </section>
        <section className="card stack">
          <div><h3>Invoice overview</h3><p className="muted">Invoices are scoped to this workspace.</p></div>
          <div className="invoice-overview-stats">
            <div><strong>{invoices.length}</strong><span className="muted">Total invoices</span></div>
            <div><strong>{invoices.filter((invoice) => invoice.status === "OVERDUE").length}</strong><span className="muted">Overdue</span></div>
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
                  <td>{formatDate(invoice.dueDate, "No due date")}</td>
                  <td>{formatMoney(invoice.amountCents, invoice.currency)}</td>
                  <td><span className={`badge ${invoice.status.toLowerCase()}`}>{invoice.status}</span></td>
                  <td className="invoice-actions">
                    <button className="btn secondary" onClick={() => void action(invoice.id, `/api/invoices/${invoice.id}/send`)}>Send</button>
                    {(invoice.status === "SENT" || invoice.status === "OVERDUE") && (
                      <button className="btn secondary" onClick={() => void markPaid(invoice.id)}>Mark paid</button>
                    )}
                    <button className="btn secondary" onClick={() => void action(invoice.id, `/api/invoices/${invoice.id}/pdf`)}>PDF</button>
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
              <div className="invoice-mobile-meta"><span>Due {formatDate(invoice.dueDate, "date not set")}</span><strong>{formatMoney(invoice.amountCents, invoice.currency)}</strong></div>
              <div className="row invoice-mobile-actions">
                <button className="btn secondary" onClick={() => void action(invoice.id, `/api/invoices/${invoice.id}/send`)}>Send</button>
                {(invoice.status === "SENT" || invoice.status === "OVERDUE") && (
                  <button className="btn secondary" onClick={() => void markPaid(invoice.id)}>Mark paid</button>
                )}
                <button className="btn secondary" onClick={() => void action(invoice.id, `/api/invoices/${invoice.id}/pdf`)}>PDF</button>
              </div>
            </article>
          ))}
          {invoices.length === 0 && <div className="empty-state">Your invoices will appear here after you create one.</div>}
        </div>
      </section>
    </div>
  );
}
