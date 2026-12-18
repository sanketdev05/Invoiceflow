import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { formatDateOnly, formatMoney } from "../utils/format";

type Invoice = {
  id: string;
  number: string;
  amountCents: number;
  currency: string;
  status: string;
  dueDate: string | null;
  client: { name: string };
};

type DashboardData = {
  currencies: string[];
  clientCount: number;
  plan: {
    planKey: string;
    status: string;
    invoiceLimit: number | null;
    totalInvoiceCount: number;
    gracePeriodEndsAt: string | null;
  };
  summary: {
    month: string;
    currency: string;
    revenueReceivedCents: number;
    outstandingCents: number;
    invoicesIssued: number;
    overdueCount: number;
  };
  monthlyRevenue: { month: string; revenueCents: number }[];
  recentInvoices: Invoice[];
};

function formatMonth(month: string, options: Intl.DateTimeFormatOptions) {
  return new Date(`${month}-01T12:00:00Z`).toLocaleDateString(undefined, {
    ...options,
    timeZone: "UTC"
  });
}

function greeting(name: string) {
  const hour = new Date().getHours();
  const timeGreeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return `${timeGreeting}, ${name.split(" ")[0] || "there"}`;
}

export default function DashboardPage() {
  const { user, workspace } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [currency, setCurrency] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const skipCurrencyFetchRef = useRef(false);

  useEffect(() => {
    let active = true;
    if (skipCurrencyFetchRef.current) {
      skipCurrencyFetchRef.current = false;
      return () => { active = false; };
    }
    const query = currency ? `?currency=${encodeURIComponent(currency)}` : "";
    setLoading(true);
    setError("");

    void api<DashboardData>(`/api/dashboard${query}`)
      .then((result) => {
        if (!active) return;
        setData(result);
        if (!currency && result.currencies.length) {
          skipCurrencyFetchRef.current = true;
          setCurrency(result.summary.currency);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load dashboard");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [currency, workspace?.id]);

  if (loading && !data) return <div className="card loading-card">Loading your workspace...</div>;
  if (!data) return <div className="notice error" role="alert">{error || "Could not load dashboard."}</div>;

  const hasInvoices = data.recentInvoices.length > 0;
  const firstRun = !hasInvoices && data.clientCount === 0;
  const monthLabel = formatMonth(data.summary.month, { month: "long", year: "numeric" });
  const maxRevenue = Math.max(...data.monthlyRevenue.map((item) => item.revenueCents), 0);
  const hasRevenue = maxRevenue > 0;
  const statusClass = data.plan.status.toLowerCase();
  const invoiceUsage = data.plan.invoiceLimit === null
    ? `${data.plan.totalInvoiceCount} invoices · Unlimited`
    : `${data.plan.totalInvoiceCount} of ${data.plan.invoiceLimit} invoices`;

  return (
    <div className="stack dashboard">
      {error && <div className="notice error" role="alert">{error}</div>}
      <header className="dashboard-heading">
        <div>
          <p className="eyebrow">{monthLabel} overview</p>
          <h2>{greeting(user?.name ?? "")}</h2>
          <p className="muted">Here’s how your business is doing this month.</p>
        </div>
        <div className="row dashboard-actions">
          <Link className="btn" to="/invoices">Create invoice</Link>
          <Link className="btn secondary" to="/clients">Add client</Link>
        </div>
      </header>

      {firstRun ? (
        <section className="card setup-card stack" aria-labelledby="setup-title">
          <div>
            <p className="eyebrow">Getting started</p>
            <h3 id="setup-title">Set up your invoicing workspace</h3>
            <p className="muted">Three simple steps to start managing your invoices and payments.</p>
          </div>
          <ol className="setup-steps">
            <li className="setup-step">
              <span className="step-number">1</span>
              <div><strong>Add your first client</strong><p className="muted">Save a client’s details so you can address their invoice.</p></div>
              <Link className="btn" to="/clients">Add a client</Link>
            </li>
            <li className="setup-step">
              <span className="step-number">2</span>
              <div><strong>Create an invoice</strong><p className="muted">Choose a client and enter the amount you’re billing.</p></div>
              <button className="btn secondary" type="button" disabled>Add a client first</button>
            </li>
            <li className="setup-step">
              <span className="step-number">3</span>
              <div><strong>Track payment</strong><p className="muted">Follow invoice status and see what’s still outstanding.</p></div>
            </li>
          </ol>
        </section>
      ) : (
        <>
          {!hasInvoices && (
            <section className="notice setup-inline">
              <div><strong>Your first invoice is one step away.</strong><p className="muted">Create an invoice for one of your {data.clientCount} clients to get started.</p></div>
              <Link className="btn" to="/invoices">Create invoice</Link>
            </section>
          )}

          <section className="grid grid-4 metrics-grid" aria-label="Business metrics">
            <article className="card metric-card">
              <div className="metric-label">Received this month</div>
              <div className="metric-value">{formatMoney(data.summary.revenueReceivedCents, data.summary.currency)}</div>
              <div className="metric-note">Paid invoices in {monthLabel}</div>
            </article>
            <article className="card metric-card">
              <div className="metric-label">Outstanding</div>
              <div className="metric-value">{formatMoney(data.summary.outstandingCents, data.summary.currency)}</div>
              <div className="metric-note">Sent and overdue invoices</div>
            </article>
            <article className="card metric-card">
              <div className="metric-label">Invoices this month</div>
              <div className="metric-value">{data.summary.invoicesIssued}</div>
              <div className="metric-note">Issued in {monthLabel}</div>
            </article>
            <article className="card metric-card">
              <div className="metric-label">Overdue invoices</div>
              <div className="metric-value">{data.summary.overdueCount}</div>
              <div className="metric-note">Need a follow-up</div>
            </article>
          </section>

          <section className="card revenue-card stack">
            <div className="section-heading">
              <div>
                <h3>Revenue received</h3>
                <p className="muted">Paid invoices over the last 12 months</p>
              </div>
              {data.currencies.length > 1 ? (
                <label className="currency-select">
                  <span>Currency</span>
                  <select value={currency || data.summary.currency} onChange={(event) => setCurrency(event.target.value)}>
                    {data.currencies.map((item) => <option key={item} value={item}>{item.toUpperCase()}</option>)}
                  </select>
                </label>
              ) : (
                <span className="currency-label">{data.summary.currency.toUpperCase()}</span>
              )}
            </div>
            {hasRevenue ? (
              <div className="revenue-chart" role="img" aria-label={`Monthly paid revenue in ${data.summary.currency.toUpperCase()} for the last 12 months`}>
                <div className="chart-bars">
                  {data.monthlyRevenue.map((item) => {
                    const height = maxRevenue > 0 ? item.revenueCents / maxRevenue * 100 : 0;
                    return (
                      <div className="chart-column" key={item.month} title={`${formatMonth(item.month, { month: "long", year: "numeric" })}: ${formatMoney(item.revenueCents, data.summary.currency)}`}>
                        <div className="chart-bar-track"><div className="chart-bar" style={{ height: `${height}%` }} /></div>
                        <span className="chart-month">{formatMonth(item.month, { month: "short" })}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="chart-empty">When an invoice is marked paid, your monthly revenue will appear here.</div>
            )}
          </section>
        </>
      )}

      {hasInvoices && (
        <section className="card recent-card stack">
          <div className="section-heading">
            <div><h3>Recent invoices</h3><p className="muted">A quick look at your latest billing activity.</p></div>
            <Link className="text-link" to="/invoices">View all invoices <span aria-hidden="true">→</span></Link>
          </div>
          <div className="table-wrap dashboard-invoice-table-wrap">
            <table className="table dashboard-invoice-table">
              <thead><tr><th>Invoice</th><th>Client</th><th>Due date</th><th>Amount</th><th>Status</th></tr></thead>
              <tbody>
                {data.recentInvoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="invoice-number">{invoice.number}</td>
                    <td>{invoice.client.name}</td>
                    <td>{formatDateOnly(invoice.dueDate, "No due date")}</td>
                    <td>{formatMoney(invoice.amountCents, invoice.currency)}</td>
                    <td><span className={`badge ${invoice.status.toLowerCase()}`}>{invoice.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="invoice-mobile-list dashboard-invoice-mobile-list">
            {data.recentInvoices.map((invoice) => (
              <article className="invoice-mobile-card" key={invoice.id}>
                <div className="invoice-mobile-heading">
                  <strong>{invoice.number}</strong>
                  <span className={`badge ${invoice.status.toLowerCase()}`}>{invoice.status}</span>
                </div>
                <strong>{invoice.client.name}</strong>
                <div className="invoice-mobile-meta">
                  <span>Due {formatDateOnly(invoice.dueDate, "date not set")}</span>
                  <strong>{formatMoney(invoice.amountCents, invoice.currency)}</strong>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="card plan-summary">
        <div>
          <p className="eyebrow">Plan & usage</p>
          <strong>{data.plan.planKey} plan</strong>
          <span className={`badge ${statusClass}`}>{data.plan.status.replace(/_/g, " ")}</span>
          {data.plan.gracePeriodEndsAt && <p className="notice warn">Grace period ends {new Date(data.plan.gracePeriodEndsAt).toLocaleString()}.</p>}
        </div>
        <div className="plan-usage">
          <span className="muted">Invoice usage</span>
          <strong>{invoiceUsage}</strong>
        </div>
        <Link className="text-link" to="/billing">Manage plan <span aria-hidden="true">→</span></Link>
      </section>
    </div>
  );
}
