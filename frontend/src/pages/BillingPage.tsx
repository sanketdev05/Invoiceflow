import { useEffect, useState } from "react";
import { api } from "../api/client";
import ConfirmationDialog from "../components/ConfirmationDialog";

type PlanKey = "FREE" | "PRO" | "BUSINESS";
type SubscriptionStatus = "INCOMPLETE" | "ACTIVE" | "PAST_DUE" | "CANCELED" | "TRIALING";

interface BillingPlan {
  id: string;
  key: PlanKey;
  name: string;
  description: string | null;
  priceCents: number;
  invoiceLimit: number | null;
  features: {
    analytics?: boolean;
    customBranding?: boolean;
    teamManagement?: boolean;
  };
}

interface Subscription {
  status: SubscriptionStatus;
  plan: BillingPlan;
  gracePeriodEndsAt: string | null;
  providerSubscriptionId: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
}

interface Entitlements {
  planKey: PlanKey;
  status: SubscriptionStatus;
  invoiceLimit: number | null;
}

interface Notification {
  id: string;
  title: string;
  message: string;
}

interface BillingPlansResponse {
  plans: BillingPlan[];
}

interface BillingSubscriptionResponse {
  subscription: Subscription | null;
  entitlements: Entitlements | null;
  renewalReminder: string | null;
  billingPortalAvailable: boolean;
}

interface NotificationsResponse {
  notifications: Notification[];
}

interface CheckoutResponse {
  checkout?: { url?: string };
}

interface BillingActionResponse {
  url?: string;
}

export default function BillingPage() {
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [sub, setSub] = useState<Subscription | null>(null);
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const [billingPortalAvailable, setBillingPortalAvailable] = useState(false);
  const [renewalReminder, setRenewalReminder] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [cancelConfirmationOpen, setCancelConfirmationOpen] = useState(false);
  const [checkoutMessage, setCheckoutMessage] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [p, s, n] = await Promise.all([
        api<BillingPlansResponse>("/api/billing/plans"),
        api<BillingSubscriptionResponse>("/api/billing/subscription"),
        api<NotificationsResponse>("/api/notifications")
      ]);
      setPlans(p.plans || []);
      setSub(s.subscription);
      setEntitlements(s.entitlements);
      setRenewalReminder(s.renewalReminder);
      setBillingPortalAvailable(Boolean(s.billingPortalAvailable));
      setNotifications(n.notifications || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load billing");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("checkout")) {
      setCheckoutMessage(params.get("checkout") === "success"
        ? "Payment completed. Your plan will update after Stripe confirms the subscription."
        : "Checkout was canceled. No plan change was made.");
      params.delete("checkout");
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params}` : ""}`;
      window.history.replaceState({}, "", nextUrl);
    }
    void load();
  }, []);

  const checkout = async (planKey: "PRO" | "BUSINESS") => {
    setBusy(planKey); setError("");
    try {
      const res = await api<CheckoutResponse>("/api/billing/checkout", { method: "POST", body: JSON.stringify({ planKey }) });
      const url = res.checkout?.url;
      if (url) window.location.assign(url);
      else await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
    } finally { setBusy(""); }
  };

  const changePlan = async (planKey: "PRO" | "BUSINESS") => {
    setBusy(planKey); setError("");
    try {
      await api<{ changed: boolean; planKey: PlanKey }>("/api/billing/plan-change", {
        method: "POST",
        body: JSON.stringify({ planKey })
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Plan change failed");
    } finally {
      setBusy("");
    }
  };

  const billingAction = async (path: string, label: string) => {
    setBusy(label); setError("");
    try {
      const result = await api<BillingActionResponse>(path, { method: "POST" });
      if (result.url) window.location.assign(result.url);
      else await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally { setBusy(""); }
  };

  const paidSubscription = sub !== null
    && ["ACTIVE", "TRIALING", "PAST_DUE"].includes(sub.status)
    && sub.plan.key !== "FREE";
  const pendingPlanKey = sub?.status === "INCOMPLETE" ? sub.plan.key : null;

  if (loading && !sub) {
    return <div className="card loading-card">Loading billing...</div>;
  }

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
        {checkoutMessage && <div className="notice" role="status">{checkoutMessage}</div>}
        <div className="notice">
          <strong>Current plan:</strong> {entitlements?.planKey ?? "..."} {sub?.gracePeriodEndsAt ? `| Grace period ends: ${new Date(sub.gracePeriodEndsAt).toLocaleString()}` : ""}
        </div>
        {renewalReminder && <div className="notice">{renewalReminder}</div>}
        {sub?.cancelAtPeriodEnd && sub.currentPeriodEnd && (
          <div className="notice warn">
            Your paid plan will remain active until {new Date(sub.currentPeriodEnd).toLocaleDateString()}, then move to Free.
          </div>
        )}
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
                onClick={() => setCancelConfirmationOpen(true)}
              >
                {busy === "cancel" ? "Scheduling..." : "Cancel at period end"}
              </button>
            )}
          </div>
        )}
        {paidSubscription && <div className="muted">Paid plan changes do not require cancellation.</div>}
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
                disabled={!!busy || (!!pendingPlanKey && pendingPlanKey !== plan.key) || paidSubscription && plan.key === sub?.plan?.key}
                onClick={() => paidSubscription
                  ? void changePlan(plan.key === "PRO" ? "PRO" : "BUSINESS")
                  : void checkout(plan.key === "PRO" ? "PRO" : "BUSINESS")}
              >
                {busy === plan.key
                  ? paidSubscription ? "Changing plan..." : "Opening checkout..."
                  : paidSubscription && plan.key === sub?.plan?.key
                    ? "Current plan"
                    : paidSubscription
                      ? `Switch to ${plan.name}`
                      : pendingPlanKey === plan.key
                        ? `Continue ${plan.name} checkout`
                        : `Choose ${plan.name}`}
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
      <ConfirmationDialog
        open={cancelConfirmationOpen}
        title="Cancel at period end?"
        description="Keep your paid plan active until the billing period ends, then move the workspace to Free?"
        confirmLabel="Cancel at period end"
        destructive
        busy={busy === "cancel"}
        onCancel={() => setCancelConfirmationOpen(false)}
        onConfirm={() => {
          setCancelConfirmationOpen(false);
          void billingAction("/api/billing/cancel", "cancel");
        }}
      />
    </div>
  );
}
