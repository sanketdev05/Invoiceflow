import { FormEvent, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import AppFooter from "../components/AppFooter";

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token") ?? "";
  const otpParam = params.get("otp") ?? "";
  const [otp, setOtp] = useState(otpParam);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/auth/password-reset/reset", {
        method: "POST",
        body: JSON.stringify(token ? { token, newPassword: password } : { otp, newPassword: password })
      });
      setMessage("Password reset successfully. You can now sign in.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password reset failed.");
    } finally {
      setBusy(false);
    }
  };

  const verifyOtp = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await api("/api/auth/password-reset/verify", {
        method: "POST",
        body: JSON.stringify({ otp })
      });
      navigate(`/reset-password?otp=${encodeURIComponent(otp)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "OTP verification failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-wrap">
        <div className="card stack">
          <Link className="auth-brand" to="/landing" aria-label="Return to InvoiceFlow landing page">
            <span className="landing-brand-mark" aria-hidden="true">I</span>
            <strong>InvoiceFlow</strong>
          </Link>
          <h2>{otpParam || token ? "Set a new password" : "Enter password-reset OTP"}</h2>
          {!otpParam && !token ? (
            <>
              {error && <div className="notice error" role="alert">{error}</div>}
              <form className="stack" onSubmit={verifyOtp}>
                <label className="field"><span>6-digit OTP</span><input type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></label>
                <button className="btn" disabled={busy || otp.length !== 6}>{busy ? "Verifying..." : "Verify OTP"}</button>
              </form>
            </>
          ) : (
            <>
              {error && <div className="notice error" role="alert">{error}</div>}
              {message && <div className="notice" role="status">{message}</div>}
              <form className="stack" onSubmit={submit}>
                <label className="field"><span>New password</span><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} maxLength={72} /></label>
                <label className="field"><span>Confirm password</span><input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={8} maxLength={72} /></label>
                <button className="btn" disabled={busy}>{busy ? "Resetting..." : "Reset password"}</button>
              </form>
            </>
          )}
          <Link className="btn secondary" to="/auth">Back to sign in</Link>
        </div>
      </div>
      <AppFooter />
    </div>
  );
}
