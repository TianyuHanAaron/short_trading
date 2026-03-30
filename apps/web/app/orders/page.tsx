import { listAlpacaOrders } from "@mvp/data";
import { requireOperatorSession } from "../../lib/operator-auth";
import { formatCurrency, formatDateTime, humanizeToken } from "../../lib/format";

export default async function OrdersPage() {
  await requireOperatorSession("/orders");
  const orders = await listAlpacaOrders();
  const openOrders = orders.filter((order) =>
    ["new", "accepted", "pending_new", "partially_filled"].includes(order.status.toLowerCase())
  ).length;

  return (
    <main className="page">
      <section className="hero">
        <span className="eyebrow">Order History</span>
        <h1>Recent Alpaca orders.</h1>
        <p>
          Order history is the operational backstop for reconciliation, failed-order diagnosis, and
          confirming that the execution layer behaved as expected.
        </p>
      </section>

      <section className="summary-strip" aria-label="Order summary">
        <article className="summary-card">
          <span className="eyebrow">Recent orders</span>
          <strong>{orders.length}</strong>
          <p>Broker orders returned by the current Alpaca history request.</p>
        </article>
        <article className="summary-card">
          <span className="eyebrow">Still working</span>
          <strong>{openOrders}</strong>
          <p>Orders that may still need cancellation, replacement, or follow-up reconciliation.</p>
        </article>
      </section>

      <section className="card">
        {orders.length === 0 ? (
          <p className="muted">
            No broker orders were returned. This can mean the account has no recent orders, the
            credentials are missing, or the API request failed.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption>Recent Alpaca order history.</caption>
              <thead>
                <tr>
                  <th>Submitted</th>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th>Status</th>
                  <th>Type</th>
                  <th>Notional</th>
                  <th>Filled Qty</th>
                  <th>Avg Fill</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id}>
                    <td>{formatDateTime(order.submittedAt)}</td>
                    <td>{order.symbol}</td>
                    <td>{humanizeToken(order.side)}</td>
                    <td>{humanizeToken(order.status)}</td>
                    <td>{humanizeToken(order.type)}</td>
                    <td>{formatCurrency(order.notionalUsd)}</td>
                    <td>{order.filledQty ?? "—"}</td>
                    <td>{formatCurrency(order.filledAvgPrice)}</td>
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
