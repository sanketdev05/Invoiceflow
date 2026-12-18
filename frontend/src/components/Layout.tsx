import { FormEvent, useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import AppFooter from "./AppFooter";

export default function Layout() {
  const { user, workspace, workspaces, logout, switchWorkspace, createWorkspace } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceError, setWorkspaceError] = useState("");
  const [logoutError, setLogoutError] = useState("");
  const [savingWorkspace, setSavingWorkspace] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  const onWorkspaceChange = async (workspaceId: string) => {
    if (!workspaceId || workspaceId === workspace?.id) return;
    setWorkspaceError("");
    try {
      await switchWorkspace(workspaceId);
      setMenuOpen(false);
      navigate("/");
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Could not switch workspace");
    }
  };

  const onCreateWorkspace = async (event: FormEvent) => {
    event.preventDefault();
    setWorkspaceError("");
    setSavingWorkspace(true);
    try {
      await createWorkspace(workspaceName);
      setWorkspaceName("");
      setCreateOpen(false);
      setMenuOpen(false);
      navigate("/");
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Could not create workspace");
    } finally {
      setSavingWorkspace(false);
    }
  };

  const onLogout = async () => {
    setLogoutError("");
    try {
      await logout();
      navigate("/landing");
    } catch (err) {
      setLogoutError(err instanceof Error ? err.message : "Could not log out");
    }
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-heading">
          <h1>InvoiceFlow</h1>
          <button className="btn secondary menu-toggle" type="button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-controls="primary-navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
            <span className={`menu-icon${menuOpen ? " is-open" : ""}`} aria-hidden="true"><span /><span /><span /></span>
          </button>
        </div>
        <div className={`sidebar-content${menuOpen ? " open" : ""}`}>
          <label className="workspace-select">
            <span>Workspace</span>
            <select value={workspace?.id ?? ""} onChange={(event) => void onWorkspaceChange(event.target.value)} aria-label="Active workspace">
              {workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <button className="workspace-create-toggle" type="button" onClick={() => { setCreateOpen(!createOpen); setWorkspaceError(""); }}>
            {createOpen ? "Cancel" : "+ Create workspace"}
          </button>
          {createOpen && (
            <form className="workspace-create-form" onSubmit={(event) => void onCreateWorkspace(event)}>
              <label className="field">
                <span>New workspace name</span>
                <input value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} maxLength={100} required />
              </label>
              <button className="btn secondary" type="submit" disabled={savingWorkspace}>{savingWorkspace ? "Creating..." : "Create and switch"}</button>
            </form>
          )}
          {workspaceError && <div className="workspace-error" role="alert">{workspaceError}</div>}
          <nav id="primary-navigation" className="nav">
            <NavLink to="/" end onClick={() => setMenuOpen(false)}>Dashboard</NavLink>
            <NavLink to="/billing" onClick={() => setMenuOpen(false)}>Billing</NavLink>
            <NavLink to="/clients" onClick={() => setMenuOpen(false)}>Clients</NavLink>
            <NavLink to="/invoices" onClick={() => setMenuOpen(false)}>Invoices</NavLink>
            <NavLink to="/analytics" onClick={() => setMenuOpen(false)}>Analytics</NavLink>
            <NavLink to="/settings" onClick={() => setMenuOpen(false)}>Settings</NavLink>
          </nav>
          <div className="sidebar-profile">
            <button
              className="profile-trigger"
              type="button"
              aria-expanded={profileOpen}
              aria-controls="profile-menu"
              onClick={() => setProfileOpen((open) => !open)}
            >
              <span className="profile-avatar" aria-hidden="true">{user?.name.slice(0, 1).toUpperCase()}</span>
              <span className="profile-identity">
                <strong>{user?.name}</strong>
                <small>{user?.email}</small>
              </span>
              <span className={`profile-chevron${profileOpen ? " open" : ""}`} aria-hidden="true">⌄</span>
            </button>
            <div id="profile-menu" className={`profile-menu${profileOpen ? " open" : ""}`} aria-hidden={!profileOpen}>
              <NavLink
                className="profile-settings"
                to="/settings"
                tabIndex={profileOpen ? 0 : -1}
                onClick={() => {
                  setProfileOpen(false);
                  setMenuOpen(false);
                }}
              >
                Settings
              </NavLink>
              <button className="profile-logout" type="button" tabIndex={profileOpen ? 0 : -1} onClick={() => void onLogout()}>
                Log out
              </button>
              {logoutError && <div className="profile-error" role="alert">{logoutError}</div>}
            </div>
          </div>
        </div>
      </aside>
      <main className="main">
        <div className="topbar">
          <span className="topbar-workspace">{workspace?.name}</span>
        </div>
        <div className="outlet" key={workspace?.id}>
          <Outlet />
        </div>
        <AppFooter />
      </main>
    </div>
  );
}
