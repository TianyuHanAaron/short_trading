# shortTrading

`shortTrading` is a production-minded local MVP for finding, validating, and operating short-selling opportunities with bounded AI workflows, deterministic risk checks, and Alpaca-backed broker execution.

The project is intentionally opinionated:

- short-first rather than generic long/short
- API-first with Alpaca, not browser-first
- bounded AI reasoning, not an autonomous agent swarm
- operator-gated live execution
- optional controlled auto-entry from scheduled scans
- local-first development with file persistence, optional Postgres, and a CLI that mirrors the web workflow

For the full operator walkthrough, see [USER_GUIDANCE.md](./USER_GUIDANCE.md).

## What the project does

The system runs a short-selling workflow in stages:

1. A short-universe screener ranks candidates using Alpaca market data, borrow flags, spread quality, and quote freshness.
2. A run is created from the dashboard or CLI for either `open_short` or `cover_short`.
3. The AI layer produces structured outputs for short thesis, squeeze-risk critique, and order planning.
4. The deterministic risk engine validates shortability, ETB status, buying power, timing, PDT and wash-trade protections, and execution constraints.
5. The worker can optionally promote ready scheduled-scan candidates into controlled paper or live runs, then submits eligible orders to Alpaca and keeps reconciling them. The promotion policy can stay in `.env` or be overridden at runtime from `/settings`.
6. Observability and run detail pages expose account state, position state, telemetry, attribution, and raw artifacts.

## Core features

- Short-universe screener with scheduled and manual scans
- Controlled auto-entry policy with paper, live-with-approval, and live-auto modes
- Direct OpenAI support through Vercel AI SDK, with optional AI Gateway routing
- Deterministic fallback behavior when LLM credentials are missing or structured generation fails
- Alpaca paper/live execution path with market-data stream and trade update stream
- Short lifecycle actions: approve, cancel, replace, create buy-to-cover runs
- Operator auth for live approval and broker-protected pages
- Observability dashboard for equity, P&L, agent attribution, and symbol performance
- Local CLI for creation, processing, approvals, scans, and reconciliation

## Architecture

### Runtime shape

- `apps/web`
  Next.js App Router dashboard and API routes
- `apps/worker`
  Long-running Node worker for run processing, reconciliation, scans, and broker streams
- `apps/cli`
  Operational CLI for local and scripted workflows
- `packages/agents`
  AI orchestration, model selection, structured generation, and fallback logic
- `packages/risk`
  Deterministic short-selling risk controls
- `packages/data`
  Alpaca account, asset, quote, order, position, and market-stream access
- `packages/execution`
  Broker submission and lifecycle operations
- `packages/orchestration`
  End-to-end run processing, approval handoff, reconciliation, and cover creation
- `packages/screener`
  Ranked short-candidate scans
- `packages/telemetry`
  P&L, attribution, and snapshot aggregation
- `packages/db`
  File store and Prisma-backed persistence
- `packages/domain`
  Shared schemas and types

### Main operator routes

- `/`
  Create runs, review recent runs, and jump into operations
- `/runs/[runId]`
  Run summary, risk outcome, broker state, lifecycle controls, and raw artifacts
- `/screener`
  Manual scans, ranked short candidates, and recent scan history
- `/observability`
  Equity, realized/open P&L, agent attribution, and symbol performance
- `/approvals`
  Live runs waiting for approval
- `/settings`
  Runtime controls for auto-entry policy overrides
- `/account`
  Alpaca account view
- `/positions`
  Current positions
- `/orders`
  Recent broker order history
- `/login`
  Operator sign-in

## Technology choices

- Next.js App Router for the operator UI and server routes
- TypeScript across the full monorepo
- Vercel AI SDK for structured LLM generation
- Direct OpenAI provider support via `OPENAI_API_KEY`
- Optional Vercel AI Gateway provider routing
- Alpaca Trading API and Market Data API
- Prisma/Postgres or local `.runtime/` JSON storage

## Quick start

1. Copy `.env.example` to `.env`
2. Install dependencies:

```bash
pnpm install
```

3. If you want Postgres, generate Prisma and push the schema:

```bash
pnpm db:generate
pnpm db:push
```

4. Start the dashboard, worker, and CLI in separate terminals:

```bash
pnpm dev:web
pnpm dev:worker
pnpm dev:cli -- runs
```

5. Open `http://localhost:3000`

## Environment highlights

### Minimal local analysis setup

This is enough to exercise the dashboard, deterministic fallback logic, and analysis-only runs:

```dotenv
AI_PROVIDER=openai
OPENAI_API_KEY=
AI_MODEL=
DATABASE_URL=
MVP_RUNTIME_DIR=./.runtime
EXECUTION_MODE=paper
EXECUTION_PROVIDER=alpaca
OPERATOR_EMAIL=operator@local
OPERATOR_PASSWORD=
SESSION_SECRET=
```

### Recommended paper-trading setup

```dotenv
AI_PROVIDER=openai
OPENAI_API_KEY=your_openai_key
AI_SCOUT_MODEL=gpt-4.1-mini
AI_THESIS_MODEL=gpt-5-mini
AI_ADVERSARY_MODEL=gpt-5-mini
AI_DECISION_MODEL=gpt-5.1

APCA_API_KEY_ID=your_alpaca_paper_key
APCA_API_SECRET_KEY=your_alpaca_paper_secret
ALPACA_BASE_URL=https://paper-api.alpaca.markets
ALPACA_MARKET_DATA_FEED=iex

EXECUTION_MODE=paper
EXECUTION_PROVIDER=alpaca
REQUIRE_APPROVAL_FOR_LIVE=true
AUTO_ENTRY_MODE=disabled
AUTO_ENTRY_NOTIONAL_USD=150
AUTO_ENTRY_MIN_SCORE=3.5
AUTO_ENTRY_MAX_CANDIDATES_PER_SCAN=1
AUTO_ENTRY_COOLDOWN_MINUTES=180
AUTO_ENTRY_REQUIRE_MARKET_OPEN=true
AUTO_ENTRY_REQUIRE_READY_CANDIDATES=true
AUTO_ENTRY_HORIZON=swing
AUTO_ENTRY_LATENCY_PROFILE=low_latency
AUTO_ENTRY_SETUP_PREFERENCE=auto
AUTO_ENTRY_MAX_SPREAD_BPS=60
AUTO_ENTRY_UNIVERSE_SIZE=1

MAX_ORDER_NOTIONAL=500
MAX_POSITION_NOTIONAL=1000
MIN_SHORT_EQUITY_USD=2000
MAX_SHORT_SPREAD_BPS=60
MAX_SHORT_QUOTE_AGE_MS=15000
SHORT_MARKET_BUFFER_PCT=0.03

OPERATOR_EMAIL=operator@local
OPERATOR_PASSWORD=choose-a-strong-password
SESSION_SECRET=choose-a-long-random-secret
```

## Common commands

### Development

```bash
pnpm dev:web
pnpm dev:worker
pnpm dev:cli -- runs
```

### Verification

Run these sequentially, not in parallel:

```bash
pnpm test
pnpm --filter @mvp/web build
pnpm check
```

Important: `@mvp/web` type-checking reads generated `.next/types`. If `pnpm check` and `pnpm --filter @mvp/web build` run at the same time, Next can rewrite those files mid-run and cause false failures.

### CLI workflow

```bash
pnpm dev:cli -- auto-entry-status
pnpm dev:cli -- auto-entry-now
pnpm dev:cli -- scan-now
pnpm dev:cli -- scans
pnpm dev:cli -- create-analysis TSLA 100 "short thesis text" "TSLA,NVDA,SMCI"
pnpm dev:cli -- create-paper TSLA 100 "short thesis text" "TSLA,NVDA,SMCI"
pnpm dev:cli -- create-live TSLA 100 "short thesis text" "TSLA,NVDA,SMCI"
pnpm dev:cli -- process <runId>
pnpm dev:cli -- show <runId>
pnpm dev:cli -- approve <runId>
pnpm dev:cli -- resume <runId>
pnpm dev:cli -- cancel <runId>
pnpm dev:cli -- replace <runId> <notionalUsd> [limitPrice]
pnpm dev:cli -- create-cover <runId> [notionalUsd]
pnpm dev:cli -- reconcile <runId>
```

`auto-entry-status` shows the effective policy record, including whether the worker is using `.env` defaults or a saved runtime override from the Settings page.

## How the workflow behaves

### Analysis mode

- no broker submission
- useful for local logic checks and thesis review
- still uses the same short-focused pipeline

### Paper mode

- uses Alpaca paper account
- enforces broker-aware short-selling risk checks
- best mode for end-to-end validation

### Live mode

- requires operator sign-in
- pauses in the approval queue before execution
- should stay heavily capped until paper performance and operational stability are proven

## Controlled auto-entry

`shortTrading` supports a guarded auto-entry policy driven by scheduled scans.

- `AUTO_ENTRY_MODE=disabled`
  Scheduled scans only rank candidates. No runs are created automatically.
- `AUTO_ENTRY_MODE=paper`
  Ready candidates can be turned into paper runs automatically, and the worker processes them immediately.
- `AUTO_ENTRY_MODE=live_approval`
  Ready candidates can be turned into live runs automatically, but they still pause in the approval queue before broker submission.
- `AUTO_ENTRY_MODE=live_auto`
  Ready candidates can be turned into live runs and submit automatically only after the same deterministic safety gates pass.

The policy also respects:

- score thresholds
- market-open requirements
- ready-only candidate gating
- symbol cooldown windows
- existing active runs
- existing Alpaca positions
- existing open Alpaca orders

## UX highlights

The current dashboard is designed to be easier to operate under pressure:

- guided create-run form with grouped sections and validation
- cleaner run detail page with summaries before raw artifacts
- explicit refresh controls for screener and observability
- lifecycle controls for cancel, replace, and cover flows
- keyboard-accessibility improvements and stronger focus states

## Current validation status

As of the latest project pass:

- `pnpm test` passes
- `pnpm --filter @mvp/web build` passes
- `pnpm check` passes when run after build

The codebase is in a good local-development state, but production readiness still depends on:

- real Alpaca paper validation during market hours
- tighter ops around secrets
- continued testing of replace/cancel/cover flows on real paper orders

## Known limits

- full-market alpha research is intentionally narrow and short-focused
- live trading remains operator-gated by design
- fully automatic live entry is optional and should remain disabled until paper validation is strong
- some broker lifecycle behaviors still need repeated paper-market validation during live sessions

## Safety note

Do not treat possession of broker credentials as production readiness. The system is designed to be cautious, but real-money use still requires disciplined paper validation, small caps, and operator review.
