import { listAlpacaPositions } from "@mvp/data";
import { requireOperatorSession } from "../../lib/operator-auth";
import { formatCurrency, formatPercent, statusClass } from "../../lib/format";

export default async function PositionsPage() {
  await requireOperatorSession("/positions");
  const positions = await listAlpacaPositions();
  const shortCount = positions.filter((position) => position.side === "short").length;
  const longCount = positions.filter((position) => position.side === "long").length;

  return (
    <main className="page">
      <section className="hero">
        <span className="eyebrow">Positions</span>
        <h1>Current Alpaca positions.</h1>
        <p>
          Position state belongs next to the approval workflow so the operator can judge exposure
          before any live order is released.
        </p>
      </section>

      <section className="summary-strip" aria-label="Position summary">
        <article className="summary-card">
          <span className="eyebrow">Open positions</span>
          <strong>{positions.length}</strong>
          <p>Total positions returned by the latest Alpaca query.</p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Short exposure</span>
          <strong>{shortCount}</strong>
          <p>Short positions that can affect approval and buy-to-cover workflows.</p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Long exposure</span>
          <strong>{longCount}</strong>
          <p>Long positions that still matter for buying power and overall account context.</p>
        </article>
      </section>

      <section className="card">
        {positions.length === 0 ? (
          <p className="muted">
            No positions were returned. This can mean the account is flat, the credentials are not
            configured, or the broker request failed.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption>Latest Alpaca positions snapshot.</caption>
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th>Qty</th>
                  <th>Avg Entry</th>
                  <th>Current Price</th>
                  <th>Market Value</th>
                  <th>Unrealized P/L</th>
                  <th>Unrealized %</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((position) => (
                  <tr key={`${position.symbol}-${position.updatedAt}`}>
                    <td>{position.symbol}</td>
                    <td>{position.side ?? "unknown"}</td>
                    <td>{position.qty}</td>
                    <td>{formatCurrency(position.avgEntryPrice)}</td>
                    <td>{formatCurrency(position.currentPrice)}</td>
                    <td>{formatCurrency(position.marketValue)}</td>
                    <td className={statusClass(position.unrealizedPl)}>{formatCurrency(position.unrealizedPl)}</td>
                    <td>
                      {position.unrealizedPlPercent == null
                        ? "—"
                        : formatPercent(position.unrealizedPlPercent * 100)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
