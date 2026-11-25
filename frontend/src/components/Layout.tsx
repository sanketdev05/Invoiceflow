import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function Layout() {
  const { user, workspace, logout } = useAuth();
  return (
    <div className="shell">
      <aside className="sidebar">
        <h1>InvoiceFlow</h1>
        <p>{workspace?.name}</p>
        <nav className="nav">
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/billing">Billing</NavLink>
          <NavLink to="/clients">Clients</NavLink>
          <NavLink to="/invoices">Invoices</NavLink>
          <NavLink to="/analytics">Analytics</NavLink>
        </nav>
      </aside>
      <main className="main">
        <div className="topbar">
          <div>
            <div style={{ fontWeight: 700 }}>{user?.name}</div>
            <div className="muted">{user?.email}</div>
          </div>
          <button className="btn secondary" onClick={() => void logout()}>Log out</button>
        </div>
        <Outlet />
      </main>
    </div>
  );
}
