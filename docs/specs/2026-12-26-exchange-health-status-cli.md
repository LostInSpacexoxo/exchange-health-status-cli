# Exchange health status CLI v0.1.0

## Goal

Provide a keyless, read-only TypeScript ESM library and CLI to check public exchange health before starting a bot. Cover Gate.io, KuCoin, Coinbase, Hyperliquid, Kraken, HTX, Binance, Bybit, OKX and Bitget.

## Decisions

- Use each Siebly SDK directly with its attribution defaults. Use public benchmark books for REST samples and spread checks. Measure nearest-rank percentiles over successful calls and report classified failures without raw errors.
- Estimate signed clock skew against the local request midpoint where server time exists. Default to warnings at 500 ms and failures at 2000 ms. Flag stale timestamps where available.
- Bound probe duration and isolate SDK resources so even an unresponsive WebSocket cannot keep the caller alive. Make first-tick measurement opt-in with `--ws`.
- Share the report between the ESM API, `check`, and periodic `watch`. Expose the benchmark and capabilities through `exchanges`.

## Acceptance criteria

All ten adapters support keyless REST, spread checks and public first ticks. Reports distinguish healthy, degraded and down, and expose unsupported clock checks. Table and JSON output support automation with exit codes 0, 1 and 2 for healthy, unhealthy and usage errors respectively. The packaged CLI and library run on Node 20+.

## Test plan

Exercise all real SDKs against local HTTP and WebSocket fixtures, including attribution defaults, thresholds, protocol errors, timeouts, teardown and CLI output. Run typecheck, build, Prettier, offline tests and an isolated tarball installation. Verify the live test refuses to run without explicit opt-in. Keep production off limits during development.
