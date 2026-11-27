import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";

export default function ClientsPage() {
  const [clients, setClients] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = async () => {
    try { setClients((await api<any>("/api/clients")).clients || []); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed to load clients"); }
  };
  useEffect(() => { void load(); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(""); setMessage("");
    try {
      await api("/api/clients", { method: "POST", body: JSON.stringify({ name, email, company: company || undefined }) });
      setName(""); setEmail(""); setCompany(""); setMessage("Client added."); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to create client"); }
  };

  return (
    <div className="grid grid-2 page-stack">
      <section className="card stack">
        <div><h2>Add a client</h2><p className="muted">Save client details to make invoicing quicker.</p></div>
        {error && <div className="notice error">{error}</div>}
        {message && <div className="notice" role="status">{message} <Link to="/invoices">Create an invoice</Link></div>}
        <form className="stack" onSubmit={submit}>
          <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} required /></label>
          <label className="field"><span>Email</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <label className="field"><span>Company</span><input value={company} onChange={(e) => setCompany(e.target.value)} /></label>
          <button className="btn">Create client</button>
        </form>
      </section>
      <section className="card stack">
        <div><h3>Your clients</h3><p className="muted">{clients.length} client{clients.length === 1 ? "" : "s"} in this workspace.</p></div>
        <div className="table-wrap">
          <table className="table"><thead><tr><th>Name</th><th>Email</th><th>Company</th></tr></thead><tbody>
            {clients.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.email}</td><td>{c.company || "-"}</td></tr>)}
            {clients.length === 0 && <tr><td colSpan={3} className="muted">Your clients will appear here after you add one.</td></tr>}
          </tbody></table>
        </div>
      </section>
    </div>
  );
}
