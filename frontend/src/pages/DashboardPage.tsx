import { useEffect, useState } from "react";
import { api } from "../api/client";

export default function DashboardPage() {
  const [data, setData] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [error, setError] = useState("");

  const load = async () => {
    try {
      const [sub, notif] = await Promise.all([
        api<any>("/api/billing/subscription"),
        api<any>("/api/notifications")
      ]);
      setData(sub);
      setNotifications(notif.notifications || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    }
  };

  useEffect(() => { void load(); }, []);

  const sub = data?.subscription;
  const ent = data?.entitlements;

  return (
    <div className="stack">
      <div className="grid grid-3">
        <div className="card"><div className="muted">Plan</div><div style={{ fontSize: "1.6rem", fontWeight: 700 }}>{ent?.planKey ?? "..."}</div></div>
        <div className="card"><div className="muted">Subscription status</div><div style={{ marginTop: 8 }}><span className={`badge ${String(sub?.status || "").toLowerCase()}`}>{sub?.status ?? "..."}</span></div></div>
        <div className="card"><div className="muted">Invoice limit</div><div style={{ fontSize: "1.6rem", fontWeight: 700 }}>{ent?.invoiceLimit ?? "Unlimited"}</div></div>
      </div>
      {error && <div className="notice error">{error}</div>}
      <div className="grid grid-2">
        <div className="card stack">
          <h3 style={{ margin: 0 }}>Feature access</h3>
          <div className="muted">Feature gating is driven by subscription state in Postgres.</div>
          <ul className="list">
            <li>Analytics: {ent?.features?.analytics ? "Enabled" : "Locked"}</li>
            <li>Custom branding: {ent?.features?.customBranding ? "Enabled" : "Locked"}</li>
            <li>Multiple users: {ent?.features?.multipleUsers ? "Enabled" : "Locked"}</li>
            <li>Advanced analytics: {ent?.features?.advancedAnalytics ? "Enabled" : "Locked"}</li>
          </ul>
          {sub?.gracePeriodEndsAt && <div className="notice warn">Grace period ends at {new Date(sub.gracePeriodEndsAt).toLocaleString()}</div>}
        </div>
        <div className="card stack">
          <h3 style={{ margin: 0 }}>Recent notifications</h3>
          {notifications.length === 0 ? <div className="muted">No notifications yet.</div> : notifications.slice(0, 5).map((n) => (
            <div key={n.id} className="notice">
              <div style={{ fontWeight: 600 }}>{n.title}</div>
              <div className="muted">{n.message}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
