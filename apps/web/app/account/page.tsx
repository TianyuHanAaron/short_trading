import { getAlpacaAccountSnapshot } from "@mvp/data";
import { requireOperatorSession } from "../../lib/operator-auth";
import { formatCurrency, formatDateTime } from "../../lib/format";

function metric(label: string, value: string) {
  return (
    <div className="metric-card">
      <span className="eyebrow">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export default async function AccountPage() {
  await requireOperatorSession("/account");
  const account = await getAlpacaAccountSnapshot();

  return (
    <main className="page">
      <section className="hero">
        <span className="eyebrow">Broker Account</span>
        <h1>Alpaca account state.</h1>
        <p>
          This page gives the operator the broker-facing account picture that should inform both
          manual approval and execution troubleshooting.
        </p>
      </section>

      {!account ? (
        <section className="card">
          <p className="muted">
            Alpaca credentials are not configured or the account request failed. Set the Alpaca
            environment variables in <code>.env</code> to populate this page.
          </p>
        </section>
      ) : (
        <>
          <section className="metric-grid">
            {metric("Portfolio Value", formatCurrency(account.portfolioValue))}
            {metric("Equity", formatCurrency(account.equity))}
            {metric("Buying Power", formatCurrency(account.buyingPower))}
            {metric("Cash", formatCurrency(account.cash))}
          </section>
          <section className="detail-grid" style={{ marginTop: 18 }}>
            <article className="card">
              <h3>Account metadata</h3>
              <dl className="stack">
                <div className="meta-pair">
                  <dt>Status</dt>
                  <dd>{account.status}</dd>
                </div>
                <div className="meta-pair">
                  <dt>Account</dt>
                  <dd>{account.accountNumber}</dd>
                </div>
                <div className="meta-pair">
                  <dt>Currency</dt>
                  <dd>{account.currency}</dd>
                </div>
                <div className="meta-pair">
                  <dt>Pattern day trader</dt>
                  <dd>{account.patternDayTrader == null ? "Unknown" : String(account.patternDayTrader)}</dd>
                </div>
                <div className="meta-pair">
                  <dt>Day trade count</dt>
                  <dd>{account.daytradeCount ?? "Unknown"}</dd>
                </div>
              </dl>
            </article>
            <article className="card">
              <h3>Market value mix</h3>
              <dl className="stack">
                <div className="meta-pair">
                  <dt>Long market value</dt>
                  <dd>{account.longMarketValue == null ? "Unknown" : formatCurrency(account.longMarketValue)}</dd>
                </div>
                <div className="meta-pair">
                  <dt>Short market value</dt>
                  <dd>{account.shortMarketValue == null ? "Unknown" : formatCurrency(account.shortMarketValue)}</dd>
                </div>
                <div className="meta-pair">
                  <dt>Last refresh</dt>
                  <dd>{formatDateTime(account.updatedAt)}</dd>
                </div>
              </dl>
            </article>
          </section>
        </>
      )}
    </main>
  );
}
