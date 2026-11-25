import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api/client";

export default function MockCheckoutPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const plan = params.get("plan") || "PRO";
  const checkoutId = params.get("checkoutId") || "";

  const complete = async () => {
    setBusy(true); setError("");
    try {
      await api("/api/billing/mock/complete-checkout", { method: "POST" });
      navigate("/billing?checkout=success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to complete mock checkout");
    } finally { setBusy(false); }
  };

  return (
    <div className="container" style={{ maxWidth: 720 }}>
      <div className="card stack">
        <h2 style={{ margin: 0 }}>Mock Checkout</h2>
        <div className="muted">This simulates a Stripe-like checkout. Completing it will emit a signed mock webhook event to the backend webhook handler.</div>
        {error && <div className="notice error">{error}</div>}
        <div className="notice">
          <div><strong>Plan:</strong> {plan}</div>
          <div><strong>Checkout ID:</strong> {checkoutId}</div>
          <div><strong>Provider:</strong> mock (Stripe-like events)</div>
        </div>
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => void complete()}>{busy ? "Processing..." : "Complete payment & send webhook"}</button>
          <button className="btn secondary" onClick={() => navigate("/billing?checkout=cancel")}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
