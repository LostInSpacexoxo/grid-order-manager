# Spot and linear perpetual grids, v0.1.0

## Goal
Ship a Node 22+ ESM library and CLI to plan passive limit grids on six venues and optionally manage their lifecycle.

## Decisions
Use decimal.js and native contract quantities throughout. Fetch market data through each venue's SDK and offer a deterministic offline fixture. Require explicit live intent, environment credentials, and durable intent records before submission. Bind recovery to the recorded account, instrument and plan. Fail closed on ambiguous order state and verify ownership before cancellation.

## Acceptance criteria
- Plan arithmetic and geometric grids with venue rounding, explicit exclusions, fee estimates, reserves and hard caps.
- Support dry-run, bounded fill-to-counter cycling, scoped cancellation, signals and offline journal inspection.
- Document and exercise all twelve venue/market combinations, publish only compiled ESM and declarations, and support installation from git.

## Test plan
Use offline SDK mocks and fixtures for normalization, payloads, rounding, caps, fills, recovery, cancellation, secret handling and README output. Run typecheck, build, offline tests and offline tarball/local-git installation checks. Provide a separate opt-in public market smoke test.

## Execution semantics
Live execution requires a journal. Exposure caps include every outstanding order in that journal. A cycle is a matched opening and closing fill, with a slot reserved for each pending closing order. Partial closing fills realize profit on the matched quantity. Journal recovery retains the original hard cycle limit. Coinbase perp aliases resolve to the native USDC-quoted Global Derivatives instrument.
