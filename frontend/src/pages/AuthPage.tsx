import { FormEvent, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import AppFooter from "../components/AppFooter";

export default function AuthPage() {
  const { user, login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [workspaceChoices, setWorkspaceChoices] = useState<{ id: string; name: string }[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState("");

  if (user) return <Navigate to="/" replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (mode === "login") {
        const result = await login(email, password, workspaceChoices.length ? selectedWorkspaceId : undefined);
        if (result.workspaceSelectionRequired) {
          setWorkspaceChoices(result.workspaces ?? []);
          setSelectedWorkspaceId(result.workspaces?.[0]?.id ?? "");
        }
      } else {
        await register(name, email, password, workspaceName || undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-wrap">
        <div className="card stack">
          <div>
            <h2 style={{ marginBottom: 4 }}>{mode === "login" ? "Sign in" : "Create account"}</h2>
            <div className="muted">InvoiceFlow billing lifecycle MVP</div>
          </div>
          {error && <div className="notice error">{error}</div>}
          <form className="stack" onSubmit={onSubmit}>
            {mode === "register" && (
              <>
                <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} required /></label>
                <label className="field"><span>Workspace name</span><input value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} placeholder="My Workspace" /></label>
              </>
            )}
            {mode === "login" && workspaceChoices.length > 0 ? (
              <>
                <div className="muted">Choose a workspace. You’ll select one each time you sign in.</div>
                <label className="field">
                  <span>Workspace</span>
                  <select value={selectedWorkspaceId} onChange={(e) => setSelectedWorkspaceId(e.target.value)} required>
                    {workspaceChoices.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
                  </select>
                </label>
                <button className="btn" disabled={loading || !selectedWorkspaceId}>{loading ? "Please wait..." : "Continue to workspace"}</button>
                <button className="btn secondary" type="button" onClick={() => {
                  setWorkspaceChoices([]);
                  setSelectedWorkspaceId("");
                  setEmail("");
                  setPassword("");
                  setError("");
                }}>
                  Use a different account
                </button>
              </>
            ) : (
              <>
                <label className="field"><span>Email</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
                <label className="field"><span>Password</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} /></label>
                <button className="btn" disabled={loading}>{loading ? "Please wait..." : mode === "login" ? "Sign in" : "Create account"}</button>
              </>
            )}
          </form>
          {!workspaceChoices.length && <button className="btn secondary" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>
            {mode === "login" ? "Need an account? Register" : "Already have an account? Sign in"}
          </button>}
        </div>
      </div>
      <AppFooter />
    </div>
  );
}
