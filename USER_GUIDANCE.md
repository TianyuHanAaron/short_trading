# User Guidance

This guide is the practical, step-by-step way to use `shortTrading` locally as an operator. It assumes you want to discover short candidates, validate them with the bounded AI workflow, and operate paper or live runs safely.

## 1. Understand the operating model

`shortTrading` is not a free-form trading chatbot.

It works as a bounded short-selling pipeline:

1. The screener ranks shortable names.
2. You create a run from the web app or CLI.
3. The AI layer produces structured short-thesis outputs.
4. The deterministic risk engine either blocks, pauses, or approves execution.
5. The worker submits and reconciles broker state.
6. You monitor runs, approvals, positions, orders, and telemetry from the dashboard.

There is also an optional automation layer:

- controlled auto-entry from scheduled scans

Three run modes exist:

- `analysis`
  No broker submission
- `paper`
  Alpaca paper trading
- `live`
  Live mode with operator approval

## 2. Install prerequisites

Before starting, make sure you have:

- Node.js 20+
- `pnpm` 10+
- an Alpaca paper account if you want broker-backed testing
- an OpenAI API key if you want direct LLM reasoning
- optionally Postgres if you want DB-backed persistence instead of local JSON storage

## 3. Open the project root

```bash
cd /Users/hantianyu/TradingAgents/shortTrading
```

## 4. Install dependencies

```bash
pnpm install
```

## 5. Create `.env`

Copy the example:

```bash
cp .env.example .env
```

Then edit it.

### Smallest useful local setup

This is enough to use the app locally with deterministic fallback and no broker execution:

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

### Recommended Alpaca paper setup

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

Notes:

- Leave `DATABASE_URL` blank if you want the default `.runtime/` JSON file store.
- If Alpaca credentials are missing, `paper` and `live` runs will be rejected by the risk engine.
- If OpenAI credentials are missing, the app can still use deterministic fallback logic.
- Keep `AUTO_ENTRY_MODE=disabled` until your paper workflow is stable.
- Only consider `AUTO_ENTRY_MODE=live_auto` after repeated paper validation and strong operator confidence.

## 6. Choose persistence

### Option A: local file store

Use this first unless you specifically want Postgres.

- leave `DATABASE_URL=` empty
- the app writes run state into `.runtime/`

### Option B: Postgres

Use this if you want a more realistic environment.

1. Set `DATABASE_URL` in `.env`
2. Generate Prisma client:

```bash
pnpm db:generate
```

3. Push the schema:

```bash
pnpm db:push
```

## 7. Start the app

Open three terminals.

### Terminal 1: web app

```bash
pnpm dev:web
```

### Terminal 2: worker

```bash
pnpm dev:worker
```

The worker is required. It processes queued runs, consumes Alpaca trade updates, maintains market-data subscriptions, refreshes telemetry, and runs scheduled short scans.

If auto-entry is enabled, the worker can also promote strong scheduled-scan candidates into fresh runs automatically.

### Terminal 3: CLI

```bash
pnpm dev:cli -- runs
```

The CLI is optional, but it is useful for manual inspection and operational actions.

## 8. Sign in as an operator

If you set:

- `OPERATOR_EMAIL`
- `OPERATOR_PASSWORD`
- `SESSION_SECRET`

then open:

`http://localhost:3000/login`

After login you can:

- access protected broker pages
- create live runs from the dashboard
- approve or reject live orders
- use lifecycle controls on runs

## 9. Learn the dashboard layout

### `/`

The home page is the main control surface:

- left side: create a run
- right side: review recent runs and operational next steps

### `/runs/[runId]`

This is the best page to understand a single workflow:

- decision summary
- risk summary
- timing and borrow checks
- broker state
- lifecycle controls
- raw artifacts in collapsible sections

### `/screener`

Use this before opening a new short run when you want the system to rank candidates.
If auto-entry is enabled, the same scan pipeline can also promote `ready` names automatically during scheduled runs.

### `/observability`

Use this after the worker has collected data:

- equity curve
- realized and unrealized P&L
- agent attribution
- symbol performance

### `/approvals`

The live approval queue.

### `/settings`

The runtime control panel for auto-entry policy.

- review whether the worker is using `.env` defaults or a runtime override
- change auto-entry mode without editing environment variables
- tune score thresholds, cooldowns, and safety requirements for scheduled promotions

### `/account`, `/positions`, `/orders`

Protected Alpaca operator pages for broker context.

## 10. Run the screener first

This is the fastest way to get a ranked short universe.

### From the UI

1. Open `/screener`
2. Click `Run manual scan`
3. Review top candidates, spread, quote age, ETB readiness, and scan history

### From the CLI

```bash
pnpm dev:cli -- scan-now
pnpm dev:cli -- scans
pnpm dev:cli -- auto-entry-status
pnpm dev:cli -- auto-entry-now
```

`auto-entry-status` shows the effective policy record, including whether the worker is using `.env` defaults or a runtime override saved from `/settings`.

`auto-entry-now` is the safest manual test of the automation policy because it runs a fresh scan, applies the same promotion rules as the worker, and processes any created runs immediately.

### Suggested Sydney operating routine

If you are operating from Sydney, the easiest way to use `shortTrading` is to split the workflow into preparation, execution, and review windows.

- Evening preparation
  Run the screener, review the watchlist, and create `analysis` runs for names you want to understand better.
- 5 to 10 minutes before the U.S. regular open
  Start or confirm `pnpm dev:web` and `pnpm dev:worker`, open `/screener`, and check `/settings` if auto-entry is enabled.
- First 90 to 120 minutes after the U.S. regular open
  This is the best execution window for this app. Rerun the screener, focus on `ready` candidates, and use `paper` or `live` with approval for the cleanest timing.
- Final hour before the U.S. close
  Review `/observability`, `/orders`, and `/positions`, reconcile active runs, and create cover workflows if a short needs to be closed.

At the time of writing, when Sydney is on AEDT and New York is on daylight saving time, the U.S. regular session maps to roughly `12:30 AM` to `7:00 AM` Sydney time. These local times can shift by an hour when daylight saving changes in either market, so the safest rule is to anchor your routine to:

- the first 2 hours after the U.S. regular open
- the final hour before the U.S. regular close

## 11. Create an analysis-only run

This is the safest first workflow because it does not send anything to Alpaca.

### From the dashboard

1. Open `/`
2. Leave mode as `Analysis only`
3. Fill out:
   - primary symbol
   - workflow
   - notional
   - setup preference
   - short universe
   - thesis
4. Submit the form
5. Open the created run

What to review on the run page:

- selected symbol and action
- short thesis
- squeeze adversary
- risk outcome
- quote freshness and spread
- raw artifacts

### From the CLI

```bash
pnpm dev:cli -- create-analysis TSLA 100 "Failed rallies and weak tape may create a short entry." "TSLA,NVDA,SMCI"
pnpm dev:cli -- process <runId>
pnpm dev:cli -- show <runId>
```

## 12. Submit a paper run

Do this only after Alpaca paper credentials are configured.

### From the dashboard

1. Set mode to `Paper`
2. Submit the run
3. Wait for the worker to process it
4. Open the run detail page

What should happen:

- the evidence pack should include Alpaca account, asset, quote, clock, and recent order context
- risk may reject the trade if timing, borrow, spread, or account constraints are bad
- accepted runs enter execution and then reconcile against Alpaca

### From the CLI

```bash
pnpm dev:cli -- create-paper TSLA 100 "Weak tape and failed rallies may justify a short entry." "TSLA,NVDA,SMCI"
pnpm dev:cli -- process <runId>
pnpm dev:cli -- show <runId>
pnpm dev:cli -- reconcile <runId>
```

## 13. Use the run detail page properly

The run detail page is the main operator surface.

Start with the summaries at the top:

- run status
- broker state
- latest quote
- order plan
- approval count

Then review:

- decision summary
- risk summary
- market timing
- broker readiness
- position context
- latest broker event

Only after that should you open the raw JSON artifacts.

## 14. Use lifecycle controls

When a run is in the right broker state and you are signed in, the run detail page can expose:

- `Cancel broker order`
- `Replace broker order`
- `Create cover run`

Use them from the dashboard when possible so the action stays inside the same audited workflow.

CLI equivalents:

```bash
pnpm dev:cli -- cancel <runId>
pnpm dev:cli -- replace <runId> <notionalUsd> [limitPrice]
pnpm dev:cli -- create-cover <runId> [notionalUsd]
```

## 15. Run a live workflow safely

Live mode should come after repeated paper validation.

Recommended sequence:

1. keep `REQUIRE_APPROVAL_FOR_LIVE=true`
2. keep `MAX_ORDER_NOTIONAL` small
3. sign in as an operator
4. create a live run
5. let the worker process the decision and risk layers
6. open `/approvals`
7. inspect the run detail page plus `/account`, `/positions`, and `/orders`
8. approve only if broker and risk context are clean

CLI flow:

```bash
pnpm dev:cli -- create-live TSLA 100 "Short thesis text" "TSLA,NVDA,SMCI"
pnpm dev:cli -- process <runId>
pnpm dev:cli -- approve <runId>
pnpm dev:cli -- resume <runId>
```

The web flow is preferred because it keeps approvals and broker state in one place.

## 16. Understand auto-entry modes

Auto-entry is not controlled from the create-run form. You can leave it in `.env` or manage a runtime override from `/settings`.

- `AUTO_ENTRY_MODE=disabled`
  Scheduled scans only rank names.
- `AUTO_ENTRY_MODE=paper`
  Scheduled scans can create and process paper short runs automatically.
- `AUTO_ENTRY_MODE=live_approval`
  Scheduled scans can create live runs automatically, but they still wait in `/approvals`.
- `AUTO_ENTRY_MODE=live_auto`
  Scheduled scans can create and submit live runs automatically after the same deterministic safety checks pass.

Recommended progression:

1. `disabled`
2. `paper`
3. `live_approval`
4. only then consider `live_auto`

If you use `/settings`, the worker will pick up the saved runtime policy on the next scheduled scan without needing a restart.

## 17. Watch observability

Open `/observability` after the worker has been running long enough to collect data.

This page helps answer:

- is the portfolio up or down?
- which symbols are helping or hurting?
- how are agent outputs performing on closed runs?
- are positions and telemetry refreshing cleanly?

It includes manual refresh controls, so you are not forced to wait for the poll interval.

## 18. Verification commands

Use this order for a clean local verification pass:

```bash
pnpm test
pnpm --filter @mvp/web build
pnpm check
```

Important: do not run `pnpm check` and `pnpm --filter @mvp/web build` in parallel. The web package reads generated `.next/types`, and parallel runs can cause false TypeScript failures.

## 19. Troubleshooting

### The dashboard creates runs but nothing happens

Make sure `pnpm dev:worker` is running.

### Paper or live runs are immediately rejected

Check:

- Alpaca credentials
- account state
- asset shortability and ETB status
- quote freshness
- spread thresholds
- market open vs closed session

### The app works but the LLM output looks deterministic

Check:

- `AI_PROVIDER`
- `OPENAI_API_KEY`
- model variables such as `AI_SCOUT_MODEL` and `AI_DECISION_MODEL`

If LLM calls fail, the system can fall back to deterministic behavior by design.

### `pnpm check` fails on `.next/types` files

Run:

```bash
pnpm --filter @mvp/web build
pnpm check
```

and make sure they are not running at the same time.

### The screener shows no candidates

This can mean:

- no Alpaca credentials
- the market-data request failed
- the configured universe and filters are too strict
- quotes are stale or spreads are too wide

### Auto-entry is enabled but no runs are being created

Check:

- `AUTO_ENTRY_MODE`
- market open vs closed session
- whether candidates are `ready` or only `watch`
- score threshold and cooldown settings
- existing active runs for the same symbol
- existing Alpaca positions or open orders for the same symbol

## 20. Operational cautions

- Paper trading is required before serious live testing.
- Live mode should remain operator-gated.
- `AUTO_ENTRY_MODE=live_auto` should stay off until paper validation is strong.
- Keep notional caps low until repeated paper validation is stable.
- Rotate any broker secret that has ever been exposed in editor context or terminal output.
