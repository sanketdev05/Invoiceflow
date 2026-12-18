import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";

export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying email...");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("The verification link is missing.");
      return;
    }
    void api<{ verified: boolean; alreadyVerified: boolean }>(
      `/api/auth/email-verification/verify/${encodeURIComponent(token)}`
    ).then((result) => {
      setStatus("success");
      setMessage(result.alreadyVerified ? "This email is already verified." : "Email verified successfully.");
    }).catch((err) => {
      setStatus("error");
      setMessage(err instanceof Error ? err.message : "Email verification failed.");
    });
  }, [token]);

  return (
    <div className="auth-page">
      <div className="auth-wrap">
        <div className="card stack">
          <h2>Email verification</h2>
          <div className={`notice ${status === "error" ? "error" : ""}`} role={status === "error" ? "alert" : "status"}>
            {message}
          </div>
          {status !== "loading" && <Link className="btn" to={status === "success" ? "/" : "/landing"}>Continue</Link>}
        </div>
      </div>
    </div>
  );
}
