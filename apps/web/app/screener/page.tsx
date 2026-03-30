import { getShortScanOverview } from "@mvp/screener";
import { ScreenerDashboard } from "../../components/screener/screener-dashboard";
import { requireOperatorSession } from "../../lib/operator-auth";

export default async function ScreenerPage() {
  await requireOperatorSession("/screener");
  const overview = await getShortScanOverview();

  return (
    <main className="page">
      <section className="hero">
        <span className="eyebrow">Short Screener</span>
        <h1>Scan the shortable universe before turning ideas into live runs.</h1>
        <p>
          The screener ranks Alpaca shortable equities using borrow eligibility, spread quality,
          quote freshness, price band filters, and breakdown-style setup heuristics. It is a
          discovery layer, not an execution loop: use it to build a watchlist outside market
          hours, then rescan during the session before turning the strongest names into focused
          runs with bounded notional.
        </p>
      </section>

      <ScreenerDashboard initialOverview={overview} />
    </main>
  );
}
