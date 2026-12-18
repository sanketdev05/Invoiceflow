import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { formatMoney } from "../utils/format";

type AnalyticsData = {
  currencies: string[];
  summary: {
    currency: string;
    totalRevenueCents: number;
    outstandingCents: number;
    invoiceCount: number;
  };
  advanced: { byStatus: Record<string, number> } | null;
};

const invoiceStatuses = [
  { key: "DRAFT", label: "Draft" },
  { key: "SENT", label: "Sent" },
  { key: "OVERDUE", label: "Overdue" },
  { key: "PAID", label: "Paid" },
  { key: "VOID", label: "Void" }
];

export default function AnalyticsPage() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [error, setError] = useState("");
  const [currency, setCurrency] = useState("");
  const skipCurrencyFetchRef = useRef(false);

  useEffect(() => {
    let active = true;
    if (skipCurrencyFetchRef.current) {
      skipCurrencyFetchRef.current = false;
      return () => { active = false; };
    }
    const query = currency ? `?currency=${encodeURIComponent(currency)}` : "";
    setError("");
    void api<AnalyticsData>(`/api/analytics/summary${query}`)
      .then((result) => {
        if (!active) return;
        setData(result);
        if (!currency && result.currencies?.length) {
          skipCurrencyFetchRef.current = true;
          setCurrency(result.summary.currency);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load analytics");
      });
    return () => { active = false; };
  }, [currency]);

  if (error) {
    return (
      <div className="stack page-stack">
        <header className="page-heading"><div><h2>Analytics</h2><p className="muted">Understand revenue and invoice activity.</p></div></header>
        <div className="card stack locked">
          <div className="notice warn">{error}</div>
          <div className="muted">Upgrade to Pro for analytics or Business for advanced analytics. Exports are gated to paid analytics plans.</div>
        </div>
      </div>
    );
  }
  if (!data) return <div className="card loading-card">Loading analytics...</div>;
  const s = data.summary;
  const statusCounts = invoiceStatuses.map((status) => ({
    ...status,
    count: data.advanced?.byStatus[status.key] ?? 0
  }));
  const maxStatusCount = Math.max(1, ...statusCounts.map((status) => status.count));
  return (
    <div className="stack page-stack">
      <header className="page-heading"><div><h2>Analytics</h2><p className="muted">Understand revenue and invoice activity. Money totals stay separated by currency.</p></div></header>
      {data.currencies?.length > 1 && (
        <div className="analytics-currency">
          <label className="currency-select">
            <span>Currency for totals</span>
            <select value={currency || s.currency} onChange={(event) => setCurrency(event.target.value)}>
              {data.currencies.map((item: string) => <option key={item} value={item}>{item.toUpperCase()}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="grid grid-3">
        <div className="card"><div className="muted">Total revenue ({s.currency.toUpperCase()})</div><div className="analytics-value">{formatMoney(s.totalRevenueCents, s.currency)}</div></div>
        <div className="card"><div className="muted">Outstanding ({s.currency.toUpperCase()})</div><div className="analytics-value">{formatMoney(s.outstandingCents, s.currency)}</div></div>
        <div className="card"><div className="muted">Invoices</div><div style={{ fontSize: "1.8rem", fontWeight: 700 }}>{s.invoiceCount}</div></div>
      </div>
      <div className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>Reports</h3>
          <a className="btn secondary" href="/api/analytics/export">Export CSV</a>
        </div>
        {data.advanced ? (
          <div className="analytics-status-grid">
            <section className="stack">
              <h4>Invoices by status</h4>
              <div className="status-chart" role="img" aria-label="Chart showing invoice counts by status">
                {statusCounts.map((status) => (
                  <div className="status-chart-row" key={status.key}>
                    <span>{status.label}</span>
                    <div className="status-bar-track">
                      <div className={`status-bar status-bar-${status.key.toLowerCase()}`} style={{ width: `${(status.count / maxStatusCount) * 100}%` }} />
                    </div>
                    <strong>{status.count}</strong>
                  </div>
                ))}
              </div>
            </section>
            <section className="stack">
              <h4>Invoice count table</h4>
              <table className="table analytics-status-table">
                <thead><tr><th>Status</th><th>Invoices</th></tr></thead>
                <tbody>{statusCounts.map((status) => (
                  <tr key={status.key}><td>{status.label}</td><td>{status.count}</td></tr>
                ))}</tbody>
              </table>
            </section>
          </div>
        ) : <div className="muted">Advanced analytics are available on the Business plan.</div>}
      </div>
    </div>
  );
}
