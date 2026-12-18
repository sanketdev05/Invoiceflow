import { FormEvent, useEffect, useState } from "react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";

type Workspace = { id: string; name: string };

export default function SettingsPage() {
  const { user, workspace, workspaces, refresh } = useAuth();
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [workspaceName, setWorkspaceName] = useState(workspace?.name ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    setName(user?.name ?? "");
    setEmail(user?.pendingEmail ?? user?.email ?? "");
  }, [user]);

  useEffect(() => {
    setWorkspaceName(workspace?.name ?? "");
  }, [workspace]);

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setBusy("profile"); setError(""); setMessage("");
    try {
      await api("/api/settings/profile", {
        method: "PATCH",
        body: JSON.stringify({ name, email })
      });
      await refresh();
      setMessage(email !== user?.email
        ? "Profile saved. Verify the new email address using the link sent to it."
        : "Profile updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update profile");
    } finally {
      setBusy("");
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    setBusy("password"); setError(""); setMessage("");
    try {
      await api("/api/settings/password", {
        method: "PATCH",
        body: JSON.stringify({ currentPassword, newPassword })
      });
      setCurrentPassword("");
      setNewPassword("");
      setMessage("Password updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update password");
    } finally {
      setBusy("");
    }
  };

  const saveWorkspace = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspace) return;
    setBusy("workspace"); setError(""); setMessage("");
    try {
      await api<{ workspace: Workspace }>(`/api/settings/workspace/${encodeURIComponent(workspace.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ name: workspaceName })
      });
      await refresh();
      setMessage("Workspace settings updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update workspace");
    } finally {
      setBusy("");
    }
  };

  const resendVerification = async () => {
    setBusy("verification"); setError(""); setMessage("");
    try {
      await api("/api/auth/email-verification/request", { method: "POST" });
      setMessage("A verification email has been sent.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send verification email");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="stack page-stack">
      <header className="page-heading">
        <div><h2>Settings</h2><p className="muted">Manage your account and workspace.</p></div>
      </header>
      {error && <div className="notice error" role="alert">{error}</div>}
      {message && <div className="notice" role="status">{message}</div>}
      <div className="grid grid-2">
        <section className="card stack">
          <h3>Profile</h3>
          <form className="stack" onSubmit={saveProfile}>
            <label className="field"><span>Name</span><input value={name} onChange={(event) => setName(event.target.value)} required maxLength={100} /></label>
            <label className="field"><span>Email</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} /></label>
            {user?.pendingEmail && <div className="notice warn">Email change pending verification for {user.pendingEmail}.</div>}
            {!user?.emailVerifiedAt && !user?.pendingEmail && <div className="notice warn">Your account email is not verified.</div>}
            <button className="btn" disabled={busy === "profile"}>{busy === "profile" ? "Saving..." : "Save profile"}</button>
          </form>
          {(user?.pendingEmail || !user?.emailVerifiedAt) && (
            <button className="btn secondary" disabled={!!busy} onClick={() => void resendVerification()}>
              {busy === "verification" ? "Sending..." : "Resend verification email"}
            </button>
          )}
        </section>

        <section className="card stack">
          <h3>Password</h3>
          <form className="stack" onSubmit={changePassword}>
            <label className="field"><span>Current password</span><input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label>
            <label className="field"><span>New password</span><input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required minLength={8} maxLength={72} /></label>
            <button className="btn" disabled={busy === "password"}>{busy === "password" ? "Updating..." : "Update password"}</button>
          </form>
        </section>

        <section className="card stack">
          <h3>Workspace</h3>
          <form className="stack" onSubmit={saveWorkspace}>
            <label className="field"><span>Workspace name</span><input value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} required maxLength={100} /></label>
            {workspaces.length > 1 && <div className="muted">This workspace belongs to your account.</div>}
            <button className="btn" disabled={busy === "workspace"}>{busy === "workspace" ? "Saving..." : "Save workspace"}</button>
          </form>
        </section>
      </div>
    </div>
  );
}
