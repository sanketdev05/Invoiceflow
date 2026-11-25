import { useEffect, useState } from "react";
import { api } from "../api/client";

export default function AnalyticsPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      try { setData(await api<any>("/api/analytics/summary")); }
      catch (err) { setError(err instanceof Error ? err.message : "Failed to load analytics"); }
    })();
  }, []);

  if (error) {
    return <div className="card stack locked"><h3 style={{ margin: 0 }}>Analytics</h3><div className="notice warn">{error}</div><div className="muted">Upgrade to Pro for analytics or Business for advanced analytics. Exports are gated to paid analytics plans.</div></div>;
  }
  if (!data) return <div className="card">Loading...</div>;
  const s = data.summary;
  return (
    <div className="stack">
      <div className="grid grid-3">
        <div className="card"><div className="muted">Total revenue</div><div style={{ fontSize: "1.8rem", fontWeight: 700 }}>${(s.totalRevenueCents / 100).toFixed(2)}</div></div>
        <div className="card"><div className="muted">Outstanding</div><div style={{ fontSize: "1.8rem", fontWeight: 700 }}>${(s.outstandingCents / 100).toFixed(2)}</div></div>
        <div className="card"><div className="muted">Invoices</div><div style={{ fontSize: "1.8rem", fontWeight: 700 }}>{s.invoiceCount}</div></div>
      </div>
      <div className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>Reports</h3>
          <a className="btn secondary" href="/api/analytics/export">Export CSV</a>
        </div>
        {data.advanced ? <pre className="notice">{JSON.stringify(data.advanced, null, 2)}</pre> : <div className="muted">Advanced analytics are available on the Business plan.</div>}
      </div>
    </div>
  );
}
