import { useState } from "react";
import { Link } from "react-router-dom";
import AppFooter from "../components/AppFooter";

const features = [
  {
    number: "01",
    title: "Keep every invoice in view",
    description: "Create invoices, track due dates, and see what needs your attention from one clear dashboard."
  },
  {
    number: "02",
    title: "Make client admin simple",
    description: "Keep client details and billing history together, ready for the next invoice."
  },
  {
    number: "03",
    title: "Know how business is doing",
    description: "Follow paid revenue, outstanding balances, and invoice activity in one place."
  }
];

export default function LandingPage() {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="landing-page">
      <header className="landing-header">
        <Link className="landing-brand" to="/landing" aria-label="InvoiceFlow home">
          <span className="landing-brand-mark" aria-hidden="true">I</span>
          InvoiceFlow
        </Link>
        <button
          className="btn secondary landing-menu-toggle"
          type="button"
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          aria-controls="landing-navigation"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span className={`menu-icon${menuOpen ? " is-open" : ""}`} aria-hidden="true"><span /><span /><span /></span>
        </button>
        <nav id="landing-navigation" className={`landing-navigation${menuOpen ? " open" : ""}`} aria-label="Main navigation">
          <a href="#features" onClick={() => setMenuOpen(false)}>Features</a>
          <Link className="landing-signin" to="/auth" onClick={() => setMenuOpen(false)}>Sign in</Link>
        </nav>
      </header>

      <main>
        <section className="landing-hero">
          <div className="landing-hero-copy">
            <p className="eyebrow">Billing, without the busywork</p>
            <h1>Spend less time chasing invoices.</h1>
            <p className="landing-intro">
              InvoiceFlow brings your clients, invoices, and business overview together so you can focus on the work you do best.
            </p>
            <div className="landing-actions">
              <Link className="btn landing-primary-action" to="/auth">Get started <span aria-hidden="true">→</span></Link>
              <a className="landing-secondary-action" href="#features">Explore features</a>
            </div>
            <p className="landing-note">A simpler way to stay on top of your billing.</p>
          </div>

          <div className="landing-preview" aria-label="InvoiceFlow dashboard preview">
            <div className="preview-topbar">
              <div><span className="preview-dot" /><span className="preview-brand">Your business</span></div>
              <span className="preview-period">This month</span>
            </div>
            <p className="preview-label">Revenue received</p>
            <div className="preview-total">$8,420<span>.00</span></div>
            <div className="preview-chart" aria-hidden="true">
              {[34, 52, 42, 70, 56, 83, 64, 96, 74, 88, 68, 100].map((height, index) => (
                <span key={index} style={{ height: `${height}%` }} />
              ))}
            </div>
            <div className="preview-summary">
              <div><span className="preview-summary-dot paid" /><span>Paid this month</span><strong>$8,420</strong></div>
              <div><span className="preview-summary-dot due" /><span>Awaiting payment</span><strong>$2,180</strong></div>
            </div>
            <div className="preview-invoice">
              <span><strong>Recent invoice</strong><small>INV-1042 · Northstar Studio</small></span>
              <span className="preview-status">Paid</span>
            </div>
          </div>
        </section>

        <section className="landing-features" id="features">
          <div className="landing-section-heading">
            <p className="eyebrow">Everything in one flow</p>
            <h2>More clarity. Fewer loose ends.</h2>
          </div>
          <div className="landing-feature-grid">
            {features.map((feature) => (
              <article className="landing-feature" key={feature.number}>
                <span className="landing-feature-number">{feature.number}</span>
                <h3>{feature.title}</h3>
                <p>{feature.description}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-cta">
          <div>
            <p className="eyebrow">Ready when you are</p>
            <h2>Make billing feel manageable.</h2>
          </div>
          <Link className="btn landing-primary-action" to="/auth">Get started <span aria-hidden="true">→</span></Link>
        </section>
      </main>
      <AppFooter />
    </div>
  );
}
