import { FormEvent, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function AuthPage() {
  const { user, login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (mode === "login") await login(email, password);
      else await register(name, email, password, workspaceName || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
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
          <label className="field"><span>Email</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <label className="field"><span>Password</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} /></label>
          <button className="btn" disabled={loading}>{loading ? "Please wait..." : mode === "login" ? "Sign in" : "Create account"}</button>
        </form>
        <button className="btn secondary" onClick={() => setMode(mode === "login" ? "register" : "login")}>
          {mode === "login" ? "Need an account? Register" : "Already have an account? Sign in"}
        </button>
      </div>
    </div>
  );
}
