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
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editCompany, setEditCompany] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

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

  const startEditing = (client: Client) => {
    setEditingClient(client);
    setEditName(client.name);
    setEditEmail(client.email);
    setEditCompany(client.company || "");
    setError("");
    setMessage("");
  };

  const cancelEditing = () => {
    setEditingClient(null);
    setEditName("");
    setEditEmail("");
    setEditCompany("");
  };

  const saveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingClient) return;
    setSavingEdit(true);
    setError("");
    setMessage("");
    try {
      const response = await api<{ client: Client; verificationEmailSent: boolean }>(
        `/api/clients/${encodeURIComponent(editingClient.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: editName,
            email: editEmail,
            company: editCompany.trim() ? editCompany : null
          })
        }
      );
      cancelEditing();
      setMessage(
        response.verificationEmailSent
          ? "Client updated. Verification email sent."
          : "Client updated."
      );
      await load(pagination.page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update client");
    } finally {
      setSavingEdit(false);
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
        {editingClient && (
          <form className="stack" onSubmit={saveEdit}>
            <h4 style={{ margin: 0 }}>Edit {editingClient.name}</h4>
            <label className="field"><span>Name</span><input value={editName} onChange={(event) => setEditName(event.target.value)} required /></label>
            <label className="field"><span>Email</span><input type="email" value={editEmail} onChange={(event) => setEditEmail(event.target.value)} required /></label>
            <label className="field"><span>Company</span><input value={editCompany} onChange={(event) => setEditCompany(event.target.value)} /></label>
            <div className="row">
              <button className="btn" disabled={savingEdit}>{savingEdit ? "Saving..." : "Save changes"}</button>
              <button className="btn secondary" type="button" onClick={cancelEditing} disabled={savingEdit}>Cancel</button>
            </div>
          </form>
        )}
        <div className="row">
          <label className="field">
            <span>Search clients</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <button className="btn secondary" onClick={() => void load(1, search)}>Search</button>
          {appliedSearch && <button className="btn secondary" onClick={() => { setSearch(""); void load(1, ""); }}>Clear</button>}
        </div>
        <div className="table-wrap">
          <table className="table"><thead><tr><th>Name</th><th>Email</th><th>Company</th><th>Status</th><th>Action</th></tr></thead><tbody>
            {clients.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.email}</td><td>{c.company || "-"}</td><td>
              {c.emailVerifiedAt
                ? <span className="badge active">Verified</span>
                : <button className="text-button" type="button" onClick={() => void resendClientVerification(c)}>Verify email</button>}
            </td><td><button className="text-button" type="button" onClick={() => startEditing(c)}>Edit</button></td></tr>)}
            {clients.length === 0 && <tr><td colSpan={5} className="muted">{appliedSearch ? "No clients match this search." : "Your clients will appear here after you add one."}</td></tr>}
          </tbody></table>
        </div>
        <PaginationControls pagination={pagination} label="clients" onPageChange={(page) => void load(page)} />
      </section>
    </div>
  );
}
