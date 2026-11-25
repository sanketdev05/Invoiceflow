import { FormEvent, useEffect, useState } from "react";
import { api } from "../api/client";

export default function InvoicesPage() {
  const [clients, setClients] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [clientId, setClientId] = useState("");
  const [amount, setAmount] = useState("100");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = async () => {
    try {
      const [c, i] = await Promise.all([api<any>("/api/clients"), api<any>("/api/invoices")]);
      setClients(c.clients || []);
      setInvoices(i.invoices || []);
      if (!clientId && c.clients?.[0]) setClientId(c.clients[0].id);
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to load invoices"); }
  };
  useEffect(() => { void load(); }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault(); setError(""); setMessage("");
    try {
      await api("/api/invoices", { method: "POST", body: JSON.stringify({ clientId, amountCents: Math.round(Number(amount) * 100), currency: "usd" }) });
      setMessage("Invoice created."); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to create invoice"); }
  };

  const action = async (id: string, path: string) => {
    setError(""); setMessage("");
    try {
      const res = await api<any>(path, { method: "POST" });
      setMessage(res.message || "Action completed."); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Action failed"); }
  };

  return (
    <div className="stack">
      <div className="grid grid-2">
        <div className="card stack">
          <h3 style={{ margin: 0 }}>Create invoice (stub)</h3>
          <div className="muted">FREE plan is limited by plan rules; Pro/Business remove the limit. PDF/email are stubbed.</div>
          {error && <div className="notice error">{error}</div>}
          {message && <div className="notice">{message}</div>}
          <form className="stack" onSubmit={create}>
            <label className="field"><span>Client</span><select value={clientId} onChange={(e) => setClientId(e.target.value)} required>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="field"><span>Amount (USD)</span><input type="number" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
            <button className="btn" disabled={!clientId}>Create invoice</button>
          </form>
        </div>
        <div className="card stack">
          <h3 style={{ margin: 0 }}>Stub actions</h3>
          <div className="notice">"Send by email" and "Generate PDF" are stubbed endpoints/logs in this MVP. They update invoice timestamps/status for demo purposes.</div>
        </div>
      </div>
      <div className="card stack">
        <h3 style={{ margin: 0 }}>Invoices</h3>
        <div className="table-wrap">
          <table className="table"><thead><tr><th>#</th><th>Client</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead><tbody>
            {invoices.map((inv) => (
              <tr key={inv.id}>
                <td>{inv.number}</td><td>{inv.client?.name}</td><td>${(inv.amountCents / 100).toFixed(2)}</td><td>{inv.status}</td>
                <td className="row">
                  <button className="btn secondary" onClick={() => void action(inv.id, `/api/invoices/${inv.id}/send`)}>Send</button>
                  <button className="btn secondary" onClick={() => void action(inv.id, `/api/invoices/${inv.id}/pdf`)}>PDF</button>
                </td>
              </tr>
            ))}
            {invoices.length === 0 && <tr><td colSpan={5} className="muted">No invoices yet.</td></tr>}
          </tbody></table>
        </div>
      </div>
    </div>
  );
}
