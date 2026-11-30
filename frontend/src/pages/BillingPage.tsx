import { useEffect, useState } from "react";
import { api } from "../api/client";

export default function BillingPage() {
  const [plans, setPlans] = useState<any[]>([]);
  const [sub, setSub] = useState<any>(null);
  const [entitlements, setEntitlements] = useState<any>(null);
  const [billingPortalAvailable, setBillingPortalAvailable] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = async () => {
    try {
      const [p, s, n] = await Promise.all([
        api<any>("/api/billing/plans"),
        api<any>("/api/billing/subscription"),
        api<any>("/api/notifications")
      ]);
      setPlans(p.plans || []);
      setSub(s.subscription);
      setEntitlements(s.entitlements);
      setBillingPortalAvailable(Boolean(s.billingPortalAvailable));
      setNotifications(n.notifications || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load billing");
    }
  };

  useEffect(() => { void load(); }, []);

  const checkout = async (planKey: "PRO" | "BUSINESS") => {
    setBusy(planKey); setError("");
    try {
      const res = await api<any>("/api/billing/checkout", { method: "POST", body: JSON.stringify({ planKey }) });
      const url = res.checkout?.url;
      if (url) window.location.assign(url);
      else await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
    } finally { setBusy(""); }
  };

  const billingAction = async (path: string, label: string) => {
    setBusy(label); setError("");
    try {
      const result = await api<any>(path, { method: "POST" });
      if (result.url) window.location.assign(result.url);
      else await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally { setBusy(""); }
  };

  const paidSubscription = ["ACTIVE", "TRIALING", "PAST_DUE"].includes(sub?.status)
    && sub?.plan?.key !== "FREE";
  const pendingPlanKey = sub?.status === "INCOMPLETE" ? sub.plan?.key : null;

  return (
    <div className="stack">
      <div className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div>
            <h2 style={{ margin: 0 }}>Billing & Subscription</h2>
            <div className="muted">Secure checkout and subscription management powered by Stripe.</div>
          </div>
          <span className={`badge ${String(sub?.status || "").toLowerCase()}`}>{sub?.status ?? "..."}</span>
        </div>
        {error && <div className="notice error">{error}</div>}
        <div className="notice">
          <strong>Current plan:</strong> {entitlements?.planKey ?? "..."} {sub?.gracePeriodEndsAt ? `| Grace period ends: ${new Date(sub.gracePeriodEndsAt).toLocaleString()}` : ""}
        </div>
        {(paidSubscription || sub?.providerSubscriptionId) && (
          <div className="row">
            {sub?.providerSubscriptionId && billingPortalAvailable && (
              <button
                className="btn secondary"
                disabled={!!busy}
                onClick={() => void billingAction("/api/billing/portal", "portal")}
              >
                {busy === "portal" ? "Opening billing..." : "Manage payment method"}
              </button>
            )}
            {paidSubscription && (
              <button
                className="btn secondary"
                disabled={!!busy}
                onClick={() => {
                  if (window.confirm("Cancel this subscription immediately and move the workspace to the Free plan?")) {
                    void billingAction("/api/billing/cancel", "cancel");
                  }
                }}
              >
                {busy === "cancel" ? "Canceling..." : "Cancel subscription"}
              </button>
            )}
          </div>
        )}
        {paidSubscription && <div className="muted">Changing plans requires canceling the current subscription first.</div>}
        {pendingPlanKey && <div className="muted">Checkout for {pendingPlanKey} is pending. Reopen that plan to continue.</div>}
      </div>

      <div className="grid grid-3">
        {plans.map((plan) => (
          <div key={plan.id} className="card stack">
            <div>
              <h3 style={{ margin: 0 }}>{plan.name}</h3>
              <div className="muted">{plan.description}</div>
            </div>
            <div className="price">${(plan.priceCents / 100).toFixed(0)}<span className="muted" style={{ fontSize: "1rem" }}>/month</span></div>
            <ul className="list">
              <li>{plan.invoiceLimit == null ? "Unlimited invoices" : `${plan.invoiceLimit} invoices/month`}</li>
              <li>{plan.features?.analytics ? "Analytics" : "No analytics"}</li>
              <li>{plan.features?.customBranding ? "Custom branding" : "Standard branding"}</li>
              <li>{plan.features?.teamManagement ? "Team management" : "Single user"}</li>
            </ul>
            {plan.key !== "FREE" ? (
              <button
                className="btn"
                disabled={!!busy || paidSubscription || (!!pendingPlanKey && pendingPlanKey !== plan.key)}
                onClick={() => void checkout(plan.key)}
              >
                {busy === plan.key ? "Opening checkout..." : pendingPlanKey === plan.key ? `Continue ${plan.name} checkout` : paidSubscription && plan.key === sub?.plan?.key ? "Current plan" : `Choose ${plan.name}`}
              </button>
            ) : (
              <button className="btn secondary" disabled>Free plan</button>
            )}
          </div>
        ))}
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Notifications</h3>
        {notifications.length === 0 ? <div className="muted">No notifications.</div> : notifications.map((n) => (
          <div key={n.id} className="notice"><strong>{n.title}</strong><div className="muted">{n.message}</div></div>
        ))}
      </div>
    </div>
  );
}
