# Whale walls v0.1.0

## Goal
Provide a strict typed ESM library and CLI to compare resting L2 liquidity across ten venues, observe pulls and plan guarded post-only orders.

## Decisions
- Use the ten npm SDKs directly for public snapshots and signed operations. Preserve their default attribution. Isolate failed venue polls and skip missing observations.
- Compare USD-equivalent quote notionals against a side median or absolute floor. Band same-side walls in bps and track observed presence and disappearances by venue, market, side and price.
- Keep planning offline with explicit instrument rules and observed wall data. Use decimal rounding. Require explicit live intent, confirmation and environment credentials. Reserve budgets atomically before sending and retain uncertain submissions. Only cancel journal-owned IDs.
- Document instrument conventions, risks, attribution and the Hyperliquid approval prominently.

## Acceptance criteria
Scan supports table, JSON and NDJSON. Watch emits bounded or continuous NDJSON. Plan and cancel-owned default to dry runs. Live actions respect per-order, session, UTC day and open-order limits, and use SDK signing. Published files include runnable CLI, ESM, declarations, README and MIT license.

## Test plan
Test analysis, rounding, CLI and journal guards offline, including local HTTP book fixtures and signed attribution for every SDK. Run typecheck, build, lint, test and isolated tarball verification. Check that the live suite fails closed without opt-in. Do not contact production during development.
