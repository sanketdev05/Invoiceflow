import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { PaginationControls, PaginationInfo } from "../components/PaginationControls";

type Client = { id: string; name: string; email: string; company: string | null; emailVerifiedAt: string | null };
type ClientListResponse = { clients: Client[]; pagination: PaginationInfo };

export default function ClientsPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [pagination, setPagination] = useState<PaginationInfo>({
    page: 1,
    pageSize: 50,
    totalItems: 0,
    totalPages: 0,
    hasPreviousPage: false,
    hasNextPage: false
  });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = async (page = pagination.page, searchValue = appliedSearch) => {
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: String(pagination.pageSize) });
      if (searchValue) query.set("search", searchValue);
      const response = await api<ClientListResponse>(`/api/clients?${query}`);
      setClients(response.clients);
      setPagination(response.pagination);
      setAppliedSearch(searchValue);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load clients");
    }
  };
  useEffect(() => { void load(1, ""); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(""); setMessage("");
    try {
      const response = await api<{ verificationEmailSent: boolean }>("/api/clients", { method: "POST", body: JSON.stringify({ name, email, company: company || undefined }) });
      setName(""); setEmail(""); setCompany(""); setMessage(response.verificationEmailSent ? "Client added. Verification email sent." : "Client added. Verification email could not be sent."); await load(1);
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to create client"); }
  };

  const resendClientVerification = async (client: Client) => {
    setError("");
    setMessage("");
    try {
      await api(`/api/clients/${encodeURIComponent(client.id)}/email-verification/request`, { method: "POST" });
      setMessage(`Verification email sent to ${client.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send verification email");
    }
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
        <div>
          <h3>Your clients</h3>
          <p className="muted">{pagination.totalItems} client{pagination.totalItems === 1 ? "" : "s"} in this workspace.</p>
        </div>
        <div className="row">
          <label className="field">
            <span>Search clients</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <button className="btn secondary" onClick={() => void load(1, search)}>Search</button>
          {appliedSearch && <button className="btn secondary" onClick={() => { setSearch(""); void load(1, ""); }}>Clear</button>}
        </div>
        <div className="table-wrap">
          <table className="table"><thead><tr><th>Name</th><th>Email</th><th>Company</th><th>Status</th></tr></thead><tbody>
            {clients.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.email}</td><td>{c.company || "-"}</td><td>
              {c.emailVerifiedAt
                ? <span className="badge active">Verified</span>
                : <button className="text-button" type="button" onClick={() => void resendClientVerification(c)}>Verify email</button>}
            </td></tr>)}
            {clients.length === 0 && <tr><td colSpan={4} className="muted">{appliedSearch ? "No clients match this search." : "Your clients will appear here after you add one."}</td></tr>}
          </tbody></table>
        </div>
        <PaginationControls pagination={pagination} label="clients" onPageChange={(page) => void load(page)} />
      </section>
    </div>
  );
}
