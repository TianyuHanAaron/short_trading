import { getObservabilityOverview } from "@mvp/telemetry";
import { ObservabilityDashboard } from "../../components/observability/observability-dashboard";
import { requireOperatorSession } from "../../lib/operator-auth";

export default async function ObservabilityPage() {
  await requireOperatorSession("/observability");
  const overview = await getObservabilityOverview();

  return (
    <main className="page">
      <section className="hero">
        <span className="eyebrow">Observability</span>
        <h1>Real-time portfolio telemetry and agent attribution.</h1>
        <p>
          This dashboard separates broker-backed portfolio gain and loss from heuristic agent
          attribution. Equity, buying power, open-position P&amp;L, and realized P&amp;L come
          from live account snapshots plus Alpaca fill history. Agent rows show attributed
          realized outcomes and closed-run win rates rather than pretending each agent controls
          its own brokerage account.
        </p>
      </section>

      <ObservabilityDashboard initialOverview={overview} />
    </main>
  );
}
