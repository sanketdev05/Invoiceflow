import { FormEvent, useEffect, useState } from "react";
import { api } from "../api/client";

export default function ClientsPage() {
  const [clients, setClients] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [error, setError] = useState("");

  const load = async () => {
    try { setClients((await api<any>("/api/clients")).clients || []); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed to load clients"); }
  };
  useEffect(() => { void load(); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError("");
    try {
      await api("/api/clients", { method: "POST", body: JSON.stringify({ name, email, company: company || undefined }) });
      setName(""); setEmail(""); setCompany(""); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to create client"); }
  };

  return (
    <div className="grid grid-2">
      <div className="card stack">
        <h3 style={{ margin: 0 }}>Add client (stub)</h3>
        {error && <div className="notice error">{error}</div>}
        <form className="stack" onSubmit={submit}>
          <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} required /></label>
          <label className="field"><span>Email</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <label className="field"><span>Company</span><input value={company} onChange={(e) => setCompany(e.target.value)} /></label>
          <button className="btn">Create client</button>
        </form>
      </div>
      <div className="card stack">
        <h3 style={{ margin: 0 }}>Clients</h3>
        <div className="table-wrap">
          <table className="table"><thead><tr><th>Name</th><th>Email</th><th>Company</th></tr></thead><tbody>
            {clients.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.email}</td><td>{c.company || "-"}</td></tr>)}
            {clients.length === 0 && <tr><td colSpan={3} className="muted">No clients yet.</td></tr>}
          </tbody></table>
        </div>
      </div>
    </div>
  );
}
