"use client";

import { useEffect, useState } from "react";
import type { ShortScanOverview } from "@mvp/domain";
import { formatCurrency, formatDateTime, formatDurationMs, formatPercent } from "../../lib/format";

function formatBps(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) {
    return "—";
  }
  return `${value.toFixed(2)} bps`;
}

export function ScreenerDashboard({
  initialOverview
}: {
  initialOverview: ShortScanOverview;
}) {
  const [overview, setOverview] = useState(initialOverview);
  const [status, setStatus] = useState("Polling every 15 seconds.");
  const [running, setRunning] = useState(false);

  async function refreshOverview() {
    try {
      const response = await fetch("/api/screener", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`Request failed: ${response.status}`);
      }

      const payload = (await response.json()) as { overview?: ShortScanOverview };
      if (payload.overview) {
        setOverview(payload.overview);
        setStatus(`Last refreshed at ${new Date(payload.overview.generatedAt).toLocaleTimeString()}.`);
      }
    } catch (error) {
      setStatus(error instanceof Error ? `Refresh failed: ${error.message}` : "Refresh failed.");
    }
  }

  useEffect(() => {
    let cancelled = false;

    const timer = window.setInterval(() => {
      if (!cancelled) {
        void refreshOverview();
      }
    }, 15000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const latestScan = overview.latestScan;
  const marketContext = overview.marketContext;
  const readyCount = latestScan?.readyCount ?? 0;
  const watchCount = latestScan?.watchCount ?? 0;
  const blockedCount = latestScan?.blockedCount ?? 0;
  const showDiscoveryMode = marketContext.phase === "discovery";
  const hasWatchlist = watchCount > 0 || latestScan?.topCandidates.some((candidate) => candidate.entryReadiness === "watch");

  let candidateMessage = "Run a scan once Alpaca credentials are configured.";
  if (latestScan?.status === "completed" && latestScan.topCandidates.length > 0 && readyCount === 0 && showDiscoveryMode) {
    candidateMessage =
      "No names are live-ready right now because the market is closed or quotes are stale. Use the ranked list below as a watchlist, then rescan during market hours before entering.";
  } else if (latestScan?.status === "completed" && latestScan.topCandidates.length > 0 && readyCount === 0) {
    candidateMessage =
      "No names are live-ready right now. The screener still found watchlist candidates, but their latest spread or quote-age checks did not clear the low-latency entry rules.";
  } else if (latestScan?.status === "completed" && latestScan.topCandidates.length === 0) {
    candidateMessage =
      "The scan completed, but nothing survived the current borrow, spread, freshness, and price-band filters.";
  } else if (latestScan?.status === "failed") {
    candidateMessage =
      latestScan.error ??
      "The latest scan failed before it could build a usable short watchlist.";
  }

  async function triggerManualScan() {
    setRunning(true);
    setStatus("Running a fresh short-universe scan...");

    try {
      const response = await fetch("/api/screener", { method: "POST" });
      if (!response.ok) {
        throw new Error(`Request failed: ${response.status}`);
      }
      const payload = (await response.json()) as {
        overview?: ShortScanOverview;
      };
      if (payload.overview) {
        setOverview(payload.overview);
        setStatus(
          `Scan completed at ${new Date(payload.overview.generatedAt).toLocaleTimeString()}.`
        );
      } else {
        setStatus("Scan completed.");
      }
    } catch (error) {
      setStatus(error instanceof Error ? `Manual scan failed: ${error.message}` : "Manual scan failed.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="stack">
      <div className="section-row">
        <div
          className={`status-banner ${marketContext.isOpen ? "success" : "info"}`}
          role="status"
          aria-live="polite"
        >
          <strong>Short-universe scan status</strong>
          <span>{status}</span>
          <span>{marketContext.summary}</span>
          <span>Generated: {new Date(overview.generatedAt).toLocaleString()}</span>
          <span>
            Market phase: <strong>{showDiscoveryMode ? "Discovery / watchlist" : "Execution / live-ready checks"}</strong>
          </span>
          <span>
            {marketContext.isOpen
              ? `Next close: ${formatDateTime(marketContext.nextClose)}`
              : `Next open: ${formatDateTime(marketContext.nextOpen)}`}
          </span>
        </div>
        <div className="inline-actions">
          <button className="button secondary" type="button" onClick={() => void refreshOverview()} disabled={running}>
            Refresh results
          </button>
          <button className="button secondary" type="button" onClick={triggerManualScan} disabled={running}>
          {running ? "Scanning..." : "Run manual scan"}
          </button>
        </div>
      </div>

      <section className="metric-grid">
        <div className="metric-card">
          <span className="eyebrow">Market phase</span>
          <strong>{showDiscoveryMode ? "Watchlist mode" : "Execution mode"}</strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Universe size</span>
          <strong>{latestScan?.universeSize ?? 0}</strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Scanned symbols</span>
          <strong>{latestScan?.scannedSymbols ?? 0}</strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Ready now</span>
          <strong>{readyCount}</strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Watchlist candidates</span>
          <strong>{watchCount}</strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Blocked</span>
          <strong>{blockedCount}</strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Feed</span>
          <strong>{latestScan?.marketDataFeed.toUpperCase() ?? "—"}</strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Latest status</span>
          <strong>{latestScan?.status.replaceAll("_", " ") ?? "No scan"}</strong>
        </div>
        <div className="metric-card">
          <span className="eyebrow">Scan duration</span>
          <strong>{formatDurationMs(latestScan?.durationMs)}</strong>
        </div>
      </section>

      <section className="detail-grid observability-grid">
        <article className="card observability-wide">
          <div className="section-row">
            <div>
              <h3>Top short candidates</h3>
              <p className="muted">
                Ranked names are filtered through Alpaca shortability plus quote-spread and
                freshness thresholds. Outside market hours, treat them as a watchlist for follow-up
                analysis rather than instant execution.
              </p>
            </div>
          </div>
          {!latestScan || latestScan.topCandidates.length === 0 ? (
            <p className="muted">{candidateMessage}</p>
          ) : (
            <>
              <div className={`status-banner ${showDiscoveryMode ? "info" : readyCount > 0 ? "success" : "info"}`}>
                <strong>{showDiscoveryMode ? "Discovery mode is active." : readyCount > 0 ? "Live-ready candidates are available." : "No names are live-ready yet."}</strong>
                <span>{candidateMessage}</span>
                {hasWatchlist ? (
                  <span>
                    Practical next step: launch an analysis or paper run from the strongest watch
                    names now, then rescan once fresh market-hour quotes are available.
                  </span>
                ) : null}
              </div>
              <div className="scan-board">
                {latestScan.topCandidates.slice(0, 10).map((candidate) => (
                  <div key={candidate.symbol} className="scan-card">
                    <header>
                      <div>
                        <div className="eyebrow">Rank {candidate.rank}</div>
                        <h3>
                          {candidate.symbol} · {candidate.setupType.replaceAll("_", " ")}
                        </h3>
                      </div>
                      <div className="agent-values">
                        <strong className="scan-score">{candidate.score.toFixed(2)}</strong>
                        <span className={`pill ${candidate.entryReadiness === "blocked" ? "failed" : candidate.entryReadiness === "watch" ? "awaiting_approval" : "completed"}`}>
                          {candidate.entryReadiness}
                        </span>
                      </div>
                    </header>
                    <div className="scan-candidate-values">
                      <span>Last {formatCurrency(candidate.lastPrice)}</span>
                      <span>Bid {formatCurrency(candidate.bidPrice)}</span>
                      <span>Ask {formatCurrency(candidate.askPrice)}</span>
                      <span>Spread {formatBps(candidate.spreadBps)}</span>
                      <span>Quote age {formatDurationMs(candidate.quoteAgeMs)}</span>
                      <span>Change {formatPercent(candidate.changeFromPrevClosePct)}</span>
                      <span>Range {formatPercent(candidate.intradayRangePositionPct)}</span>
                    </div>
                    <div className="scan-candidate-values">
                      <span>{candidate.shortable ? "Shortable" : "Not shortable"}</span>
                      <span>{candidate.easyToBorrow ? "ETB" : "Borrow constrained"}</span>
                      <span>{candidate.marginable ? "Marginable" : "Not marginable"}</span>
                    </div>
                    <div className="scan-candidate-row">
                      <strong>Why it ranked</strong>
                      <div className="scan-candidate-values">
                        {candidate.scoreBreakdown.map((entry) => (
                          <span key={`${candidate.symbol}-${entry.label}`}>
                            {entry.label}: {entry.value > 0 ? "+" : ""}
                            {entry.value.toFixed(2)}
                          </span>
                        ))}
                      </div>
                      <p className="muted">
                        {candidate.reasons.length > 0
                          ? candidate.reasons.join(" ")
                          : "No narrative reasons were generated for this candidate."}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </article>

        <article className="card">
          <h3>Recent scans</h3>
          <p className="muted">
            Manual and scheduled scans are stored separately from trade runs so discovery stays auditable.
          </p>
          <div className="scan-board">
            {overview.recentScans.length === 0 ? (
              <p className="muted">No stored scans yet.</p>
            ) : (
              overview.recentScans.map((scan) => (
                <div key={scan.id} className="scan-card">
                  <header>
                    <div>
                      <strong>{new Date(scan.at).toLocaleString()}</strong>
                      <div className="meta">
                        <span>{scan.source}</span>
                        <span>{scan.marketDataFeed.toUpperCase()}</span>
                      </div>
                    </div>
                    <span className={`pill ${scan.status === "failed" ? "failed" : "completed"}`}>
                      {scan.status}
                    </span>
                  </header>
                  <div className="scan-candidate-values">
                    <span>{scan.scannedSymbols} symbols</span>
                    <span>{scan.candidateCount} candidates</span>
                    <span>{formatDurationMs(scan.durationMs)}</span>
                    <span>Top {scan.topCandidates[0]?.symbol ?? "—"}</span>
                  </div>
                  {scan.notes.length > 0 ? <p className="muted">{scan.notes.join(" ")}</p> : null}
                  {scan.error ? <p className="negative">{scan.error}</p> : null}
                </div>
              ))
            )}
          </div>
        </article>
      </section>
    </div>
  );
}
