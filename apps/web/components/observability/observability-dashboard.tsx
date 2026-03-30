"use client";

import { useEffect, useState } from "react";
import type { ObservabilityOverview } from "@mvp/domain";
import { formatCurrency, formatPercent, statusClass } from "../../lib/format";

function buildLinePath(points: number[], width: number, height: number) {
  if (points.length === 0) {
    return "";
  }

  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;

  return points
    .map((value, index) => {
      const x = (index / Math.max(points.length - 1, 1)) * width;
      const y = height - ((value - min) / range) * height;
      return `${index === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

function CurveChart<T extends { at: string }>({
  title,
  subtitle,
  points,
  yAccessor,
  ariaLabel,
  emptyText,
  pathClassName
}: {
  title: string;
  subtitle: string;
  points: T[];
  yAccessor: (point: T) => number;
  ariaLabel: string;
  emptyText: string;
  pathClassName?: string;
}) {
  const values = points.map(yAccessor);
  const width = 640;
  const height = 220;
  const path = buildLinePath(values, width, height);

  return (
    <article className="card observability-wide">
      <div className="section-row">
        <div>
          <h3>{title}</h3>
          <p className="muted">{subtitle}</p>
        </div>
      </div>
      <div className="chart-shell">
        {values.length === 0 ? (
          <p className="muted">{emptyText}</p>
        ) : (
          <>
            <svg className="line-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
              <path d={path} className={pathClassName} />
            </svg>
            <div className="chart-meta">
              <span>{new Date(points[0].at).toLocaleTimeString()}</span>
              <span>{new Date(points.at(-1)?.at ?? "").toLocaleTimeString()}</span>
            </div>
          </>
        )}
      </div>
    </article>
  );
}

function SymbolPerformanceChart({ overview }: { overview: ObservabilityOverview }) {
  const rows = overview.symbolPerformance.slice(0, 8);
  const maxAbs = rows.reduce((max, row) => Math.max(max, Math.abs(row.totalPnlUsd)), 0) || 1;

  return (
    <article className="card observability-wide">
      <h3>Symbol performance</h3>
      <p className="muted">
        Total P&amp;L combines realized broker fill history with current unrealized position state.
      </p>
      {rows.length === 0 ? (
        <p className="muted">No symbol performance data yet.</p>
      ) : (
        <div className="symbol-performance-board">
          {rows.map((row) => (
            <div key={row.symbol} className="symbol-performance-row">
              <div className="symbol-performance-head">
                <strong>{row.symbol}</strong>
                <span className="muted">
                  {row.wins}/{row.closedRuns} wins
                </span>
              </div>
              <div className="symbol-bar-track">
                <div
                  className={`symbol-bar ${statusClass(row.totalPnlUsd)}`}
                  style={{ width: `${Math.max((Math.abs(row.totalPnlUsd) / maxAbs) * 100, 2)}%` }}
                />
              </div>
              <div className="symbol-performance-values">
                <span className={statusClass(row.realizedPnlUsd)}>
                  realized {formatCurrency(row.realizedPnlUsd)}
                </span>
                <span className={statusClass(row.unrealizedPnlUsd)}>
                  open {formatCurrency(row.unrealizedPnlUsd)}
                </span>
                <span className={statusClass(row.totalPnlUsd)}>
                  total {formatCurrency(row.totalPnlUsd)}
                </span>
                <span>{formatPercent(row.winRatePct)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

export function ObservabilityDashboard({
  initialOverview
}: {
  initialOverview: ObservabilityOverview;
}) {
  const [overview, setOverview] = useState(initialOverview);
  const [status, setStatus] = useState("Polling every 5 seconds.");
  const [refreshing, setRefreshing] = useState(false);

  async function refreshOverview() {
    setRefreshing(true);
    try {
      const response = await fetch("/api/telemetry/overview", {
        cache: "no-store"
      });

      if (!response.ok) {
        throw new Error(`Request failed: ${response.status}`);
      }

      const payload = (await response.json()) as { overview?: ObservabilityOverview };
      if (payload.overview) {
        setOverview(payload.overview);
        setStatus(`Last refreshed at ${new Date(payload.overview.generatedAt).toLocaleTimeString()}.`);
      }
    } catch (error) {
      setStatus(error instanceof Error ? `Refresh failed: ${error.message}` : "Refresh failed.");
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    let cancelled = false;

    const timer = window.setInterval(() => {
      if (!cancelled) {
        void refreshOverview();
      }
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <div className="stack">
      <div className="section-row">
        <div className="status-banner info" role="status" aria-live="polite">
          <strong>Live telemetry</strong>
          <span>{status}</span>
          <span>Generated: {new Date(overview.generatedAt).toLocaleString()}</span>
        </div>
        <button className="button secondary" type="button" onClick={() => void refreshOverview()} disabled={refreshing}>
          {refreshing ? "Refreshing..." : "Refresh now"}
        </button>
      </div>

      <section className="metric-grid">
        <div className="metric-card">
          <span className="eyebrow">Equity</span>
          <strong>{formatCurrency(overview.summary.equity)}</strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Open P&amp;L</span>
          <strong className={statusClass(overview.summary.totalUnrealizedPnlUsd)}>
            {formatCurrency(overview.summary.totalUnrealizedPnlUsd)}
          </strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Realized P&amp;L</span>
          <strong className={statusClass(overview.summary.totalRealizedPnlUsd)}>
            {formatCurrency(overview.summary.totalRealizedPnlUsd)}
          </strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Net P&amp;L</span>
          <strong className={statusClass(overview.summary.totalNetPnlUsd)}>
            {formatCurrency(overview.summary.totalNetPnlUsd)}
          </strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Closed Run Win Rate</span>
          <strong>{formatPercent(overview.summary.closedRunWinRatePct)}</strong>
          <span className="muted">{overview.summary.closedRunCount} closed runs</span>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Buying Power</span>
          <strong>{formatCurrency(overview.summary.buyingPower)}</strong>
        </div>
      </section>

      <section className="detail-grid observability-grid">
        <CurveChart
          title="Equity curve"
          subtitle="Live account snapshots collected by the worker."
          points={overview.equityCurve}
          yAccessor={(point) => point.equity}
          ariaLabel="Portfolio equity curve"
          emptyText="No portfolio snapshots yet. Start the worker with Alpaca credentials."
        />

        <CurveChart
          title="Realized P&L curve"
          subtitle="Cumulative realized P&L derived from Alpaca fill history."
          points={overview.realizedCurve}
          yAccessor={(point) => point.cumulativeRealizedPnlUsd}
          ariaLabel="Realized profit and loss curve"
          emptyText="No realized fill history has been observed yet."
          pathClassName="line-chart-realized"
        />

        <article className="card">
          <h3>Agent attribution</h3>
          <p className="muted">
            Win rate is calculated only on closed runs. Attributed P&amp;L is still heuristic, but
            it is now anchored to realized outcomes when a round trip completes.
          </p>
          <div className="agent-board">
            {overview.agentSummary.map((agent) => (
              <div key={agent.agentName} className="agent-row">
                <div>
                  <strong>{agent.agentName}</strong>
                  <div className="muted">
                    {agent.wins}/{agent.closedRuns} wins
                    {agent.breakevenRuns > 0 ? `, ${agent.breakevenRuns} flat` : ""}
                  </div>
                </div>
                <div className="agent-values">
                  <span>{formatPercent(agent.winRatePct)}</span>
                  <span className={statusClass(agent.totalAttributedPnlUsd)}>
                    {formatCurrency(agent.totalAttributedPnlUsd)}
                  </span>
                  <span className={statusClass(agent.avgScore)}>score {agent.avgScore.toFixed(3)}</span>
                </div>
              </div>
            ))}
          </div>
        </article>

        <article className="card">
          <h3>Live positions</h3>
          {overview.latestPositions.length === 0 ? (
            <p className="muted">No live positions in the latest broker snapshot.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Qty</th>
                    <th>Current</th>
                    <th>Market Value</th>
                    <th>Unrealized</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.latestPositions.map((position) => (
                    <tr key={`${position.symbol}-${position.at}`}>
                      <td>{position.symbol}</td>
                      <td>{position.qty}</td>
                      <td>{formatCurrency(position.currentPrice)}</td>
                      <td>{formatCurrency(position.marketValue)}</td>
                      <td className={statusClass(position.unrealizedPnlUsd)}>
                        {formatCurrency(position.unrealizedPnlUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>

        <SymbolPerformanceChart overview={overview} />

        <article className="card observability-wide">
          <h3>Run telemetry</h3>
          {overview.recentRunMetrics.length === 0 ? (
            <p className="muted">No run telemetry yet. Create and process a few runs first.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Status</th>
                    <th>Latest</th>
                    <th>Entry</th>
                    <th>Open P&amp;L</th>
                    <th>Realized P&amp;L</th>
                    <th>Closed</th>
                    <th>Slippage</th>
                    <th>Decision</th>
                    <th>Approval</th>
                    <th>Fill</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.recentRunMetrics.map((metric) => (
                    <tr key={metric.runId}>
                      <td>
                        {metric.side.toUpperCase()} {metric.symbol}
                      </td>
                      <td>{metric.brokerStatus ?? metric.status}</td>
                      <td>{formatCurrency(metric.latestPrice)}</td>
                      <td>{formatCurrency(metric.entryPrice)}</td>
                      <td className={statusClass(metric.unrealizedPnlUsd)}>
                        {formatCurrency(metric.unrealizedPnlUsd)}
                      </td>
                      <td className={statusClass(metric.realizedPnlUsd)}>
                        {formatCurrency(metric.realizedPnlUsd)}
                      </td>
                      <td>
                        {metric.isClosed
                          ? (metric.realizedPnlUsd ?? 0) > 0
                            ? "win"
                            : (metric.realizedPnlUsd ?? 0) < 0
                              ? "loss"
                              : "flat"
                          : "open"}
                      </td>
                      <td className={statusClass(metric.slippageBps)}>
                        {metric.slippageBps == null ? "—" : `${metric.slippageBps.toFixed(2)} bps`}
                      </td>
                      <td>{metric.decisionLatencyMs == null ? "—" : `${metric.decisionLatencyMs} ms`}</td>
                      <td>{metric.approvalLatencyMs == null ? "—" : `${metric.approvalLatencyMs} ms`}</td>
                      <td>{metric.fillLatencyMs == null ? "—" : `${metric.fillLatencyMs} ms`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>
      </section>
    </div>
  );
}
