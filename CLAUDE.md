# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Node ≥ 22.17 is required (SvelteKit 3); run `source ~/.nvm/nvm.sh && nvm use` first (`.nvmrc` pins it).

- `npm run dev`: dev server. It reads `.env` itself and uses `DATA_DIR` (default `data/`, git-ignored; copy from `data.example/`)
- `npm test`: vitest, single run. For a single test: `npx vitest run -t "cap spill"`
- `npm run check`: svelte-check (types)
- `npm run build && DATA_DIR=data.example node build`: production server on :3000
- `docker compose up -d --build`: local deploy (reads `.env`, mounts `./data:/data` writable for the Rules page)
- Pushing a `v*` tag runs `.github/workflows/docker.yml`: tests + check, then publishes `ghcr.io/<repo>:<version>` and `:latest` (README has a Traefik compose example). Pushing `main` builds nothing.
- `.githooks/pre-push` runs tests + check before each push (enable per clone: `git config core.hooksPath .githooks`)

## Architecture

SvelteKit 3 + Svelte 5 (runes), adapter-node. There is no database: the state is the user's YAML rule files plus Actual Budget transactions.

- `src/lib/schema.ts`: zod schemas for card, offer and merchant YAML. This is the rule language; keep the README's "Writing rules" section in sync with it.
- `src/lib/engine.ts`: all reward math, pure and I/O-free, and safe to import client-side. Key ideas:
  - `periodRange` is UTC string-date math. A statement day belongs to the closing cycle, and statement days are clamped to the month's length.
  - `buildCtx` **replays** each card's transactions in date order through `earn()`, so caps fill exactly where they did. Cap usage is keyed `capId|periodStart`, with `capId` = the cap's `group`, or else `ruleIdx.capIdx`. It also records reward units earned per transaction and computes `limits` from Actual account balances (credit: one limit per `limit_group`/account; debit: account balance).
  - `rank` puts cards whose limit/balance can't cover the purchase last (`overLimit`).
  - Points balances: `balances.yaml` holds a snapshot per pool (`rewardPools`: dual cards on one account share the first card's id). `pointsEstimate` = snapshot + units earned after `as_of` − `#cm-used-<card>-<n>` tags after it.
  - `earn()` walks rules in order: matching `bonus` rules stack (each with its own caps) until the first matching non-bonus rule, which ends the walk.
  - `belongsTo` applies a card's `actual_match` regex per field (so `^` anchors work), or accepts the `#cm-card-<id>` tag.
  - `evaluate` computes net cost = price − instant offers − reward ₹ − cashback offers − milestone (only when this purchase crosses it) + fees.
  - `rank` sorts by net cost, with ties going to the later pay-by date.
- Rewards report (engine): `rewardRows` gives one ₹ row per transaction (shared-account rows count once), `sumBy` groups them, `cycleCheck` compares expected units per statement cycle with the bank's: `received.yaml` (typed in), else cashback credits dated in the next cycle (intro/welcome ones are one-off `bonus`). `buildCtx` keeps `lost` (units a full cap cost) and `offStatement` (units from `off_statement` rules, left out of the check) per transaction.
- "Wrong card" report: `betterCards` (engine) replays all purchases greedily in date order with simulated caps, net of fees and matched refunds, among cards that `canPay` (UPI needs a RuPay credit card; merchant `cards` whitelist, also applied by `rank`) and were `opened` (oldest Actual row, from `loadTransactions`). Transaction ids in `deliberate.yaml` (`/api/deliberate`) stay on their card. `CardState.capsHit` records each filled cap.
- `planRedemption` (engine): ranks a card's `redemptions` by ₹/point after fee and limits, then greedily spends the balance best-first (skipped options excluded; `max_share` options draw on one shared planned purchase).
- `src/lib/server/config.ts`: loads and validates YAML on every request (edits apply live), and cross-checks merchant and category names so a typo is an error, not a silent non-match. Valid categories = `categoriesOf()` in schema.ts (standard list + merchants.yaml names).
  - `saveRule` backs the `/rules` editor. It does three things:
    - A path whitelist regex blocks traversal.
    - Version tags (a content hash, or `'new'` for a file that doesn't exist yet) detect conflicts.
    - It validates by calling `loadConfig(dir, {file: content})` against all the other files, then writes with tmp + rename.
- `src/lib/server/actual.ts`: the `@actual-app/api` client. It is a process-wide singleton, so every call goes through `exclusive()`. Syncs are throttled to one per 60 s. Amounts are converted from Actual's negative paise to positive ₹.
- `src/lib/server/state.ts`: `getState()` = config + `balances.yaml` + `received.yaml` + Actual transactions and account balances (from the earliest active period start or snapshot date) → `Ctx`. Missing or broken Actual degrades to warnings. Statement cashback credits are dropped by `isRewardCredit` (engine sign: credits negative), as are rows mapped to category `ignore` and credits with no merchant and category `other` (repayments, not refunds). Transfers are skipped except for cards with `actual_match` (debit card paying a bill → category `card-bill`). Split parents count in full, classified via `splitCategory` (engine); child rows are skipped. `today()` is local time (Docker sets `TZ=Asia/Kolkata`).
- Routes: `/` dashboard, `/best` (GET form: shareable URL), `/log` (page) + `/api/log` (JSON POST), `/redeem` (GET form), `/rewards` (GET form; loads all history via `getState(date, from)`) + `/api/received`, `/rules` + `/api/rules`, `/api/balance` (dashboard points snapshot), `/txns` (GET form) + `/api/classify` (`applyFix` in config.ts edits merchants.yaml via `parseDocument`, keeping comments, then `saveRule`). `buildCtx` keeps per-transaction `earned`/`rules` for it; the loader also returns `skipped` (rows `actual_match` left out) and `credits` (reward credits).
  - The `/api/*` endpoints use JSON on purpose. Form posts would need `ORIGIN` set for CSRF checks behind plain-http LAN/Tailscale hostnames.
- `src/hooks.server.ts`: optional basic auth via `APP_PASSWORD`.

Quick log writes notes tags (`#cm-card-<id>`, `#cm-<merchant>`, `#cm-via-<channel>`, `#cm-offer-<id>`, `#cm-used-<card>-<points>`) that `classify()` reads back. When a bank statement is imported later, Actual's reconciliation merges the bank row into the logged entry and keeps those notes (verified against Actual 27.1).

## Conventions

- Import from lib with the `.ts` extension: `import { rank } from '#lib/engine.ts'`. Kit 3 uses the `#lib` subpath alias, not `$lib`.
- `@actual-app/api` is pinned exactly. It must match the user's Actual server version.
- Engine changes get a scenario in `src/lib/engine.test.ts`, which uses inline YAML fixtures. That file also checks that `data.example/` validates.
