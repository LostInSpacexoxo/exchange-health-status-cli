# exchange-health-status-cli

Run a keyless preflight check before starting a trading bot. The TypeScript ESM library and CLI measure REST latency, server clock skew, bid-ask spread and optional WebSocket first-tick latency on ten exchanges. Requires Node.js 20+.

## Install and run

Install from GitHub and build from source:

```sh
git clone https://github.com/LostInSpacexoxo/exchange-health-status-cli.git
cd exchange-health-status-cli
npm ci --ignore-scripts
npm run build
node dist/cli.js --help
node dist/cli.js exchanges
node dist/cli.js check
node dist/cli.js check --exchanges gateio,kucoin,coinbase,okx --ws
node dist/cli.js check --samples 5 --json
node dist/cli.js watch --count 3 --interval-ms 10000
```

Once published on npm, you can also run it directly with `npx exchange-health-status-cli@0.1.0 check`.

## Reading a report

Observed live keyless CLI output from `node dist/cli.js check --exchanges gateio,kucoin,coinbase,hyperliquid,kraken,htx,bybit,okx,bitget --ws --timeout-ms 10000` (26 Dec 2026; live measurements vary by region, and Binance WebSocket endpoints may return HTTP 451 in geo-restricted regions while REST probes succeed):

```text
Exchange     Symbol    Status  REST p50/p95/max ms  Skew ms  Spread bps  WS open/tick ms
gateio       BTC_USDT  ok      142.8/584.6/584.6    380      0.02        658.8/1707.0
kucoin       BTC-USDT  ok      251.6/470.5/470.5    380      0.02        689.9/801.3
coinbase     BTC-USD   ok      18.1/139.1/139.1     386      0.00        319.8/397.8
hyperliquid  BTC       ok      211.2/698.4/698.4    n/a      0.20        430.6/611.3
kraken       BTC/USD   ok      16.0/85.6/85.6       433      0.02        573.0/751.7
htx          btcusdt   ok      110.4/171.3/171.3    381      0.00        331.3/442.7
bybit        BTCUSDT   ok      342.5/500.9/500.9    474      0.02        405.2/513.0
okx          BTC-USDT  ok      148.4/190.9/190.9    384      0.02        346.9/457.2
bitget       BTCUSDT   ok      121.8/154.6/154.6    380      0.00        625.5/1061.6
```

`check` runs all exchanges concurrently unless you select IDs with `--exchanges`. The worst probe determines each exchange's status and the worst exchange determines the report. Exit codes are **0** for healthy, **1** for degraded or down and **2** for invalid arguments. `watch` waits 30 seconds between rounds by default, runs until interrupted unless given `--count`, and remembers any unhealthy round for its exit code.

| Probe     | Defaults and interpretation                                                                                                                                                                                                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REST      | `--samples 3` (1–100) sequential book calls per exchange. Nearest-rank p50, p95 and max use successful samples. Partial failure or p95 above `--max-p95-ms 1000` degrades health. No usable samples means down and null latencies.                                                                                                        |
| Clock     | Server time minus the local request midpoint in milliseconds. Absolute skew at `--skew-warn-ms 500` degrades health and at `--skew-fail-ms 2000` marks it down. Kraken reports whole seconds, so its estimate uses the center of the second with ±500 ms precision. Hyperliquid has no dedicated time endpoint and reports `unsupported`. |
| Spread    | The worst sampled book is shown. Bid at or above ask marks it down. Spread above `--max-spread-bps 10` (relative to midpoint) or age above `--max-age-ms 10000` degrades health. Age uses the local clock at receipt. Kraken uses the latest top-level change. Binance spot depth has no timestamp, so age is null.                       |
| WebSocket | `--ws` measures time from subscription start to open and to first market data, including public connection setup. Acknowledgements do not count. Without this flag the probe reports `skipped`.                                                                                                                                           |

`--timeout-ms 5000` (maximum 60000) bounds each sample, clock request and first-tick wait separately. Failed clock requests or requested WebSocket checks mark the exchange down. Each check closes its SDK sockets and terminates its workers. The first Hyperliquid sample includes the SDK's asset metadata lookup.

Use `--json` for a single report or one JSON line per watch round. Errors expose only a category (`http`, `network`, `timeout`, `sdk` or `invalid-data`) and HTTP status when available. `exchanges --json` lists IDs, symbols and supported probes without making requests.

## ESM library

```js
import { check } from "exchange-health-status-cli";

const report = await check({
  exchanges: ["kraken", "coinbase"],
  samples: 5,
  skewWarnMs: 750,
  skewFailMs: 2500,
  maxSpreadBps: 8,
  ws: true,
});
for (const { exchange, status, rest } of report.results) {
  console.log(exchange, status, rest.p95Ms);
}
```

`check()` returns the same report as `check --json`. The package also exports `defaults`, `exchanges` and TypeScript types including `CheckOptions` and `Report`.

## Exchange SDKs

This project uses the Siebly SDKs because they make signing, types and reconnects easy to use. The probes only use public, read-only SDK methods, require no credentials and preserve SDK broker, referral and channel defaults. There is no telemetry or postinstall script.

| Exchange    | Benchmark            | npm                                                                              | GitHub                                                |
| ----------- | -------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Gate.io     | BTC_USDT             | [gateio-api](https://www.npmjs.com/package/gateio-api)                           | [Source](https://github.com/sieblyio/gateio-api)      |
| KuCoin      | BTC-USDT             | [kucoin-api](https://www.npmjs.com/package/kucoin-api)                           | [Source](https://github.com/sieblyio/kucoin-api)      |
| Coinbase    | BTC-USD              | [coinbase-api](https://www.npmjs.com/package/coinbase-api)                       | [Source](https://github.com/sieblyio/coinbase-api)    |
| Hyperliquid | BTC perpetual (USDC) | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [Source](https://github.com/sieblyio/hyperliquid-api) |
| Kraken      | BTC/USD              | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api)           | [Source](https://github.com/sieblyio/kraken-api)      |
| HTX         | btcusdt              | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api)                 | [Source](https://github.com/sieblyio/htx-api)         |
| Binance     | BTCUSDT              | [binance](https://www.npmjs.com/package/binance)                                 | [Source](https://github.com/sieblyio/binance)         |
| Bybit       | BTCUSDT              | [bybit-api](https://www.npmjs.com/package/bybit-api)                             | [Source](https://github.com/sieblyio/bybit-api)       |
| OKX         | BTC-USDT             | [okx-api](https://www.npmjs.com/package/okx-api)                                 | [Source](https://github.com/sieblyio/okx-api)         |
| Bitget      | BTCUSDT              | [bitget-api](https://www.npmjs.com/package/bitget-api)                           | [Source](https://github.com/sieblyio/bitget-api)      |

## Verification

Run `npm run typecheck`, `npm run build`, `npm run lint` and `npm test`. The offline suite uses real SDKs with loopback HTTP and WebSocket servers. `npm run verify:package` installs the tarball with scripts disabled in a temporary directory and checks CLI help and ESM import.

`npm run test:live` exits 2 unless explicitly enabled. `EXCHANGE_HEALTH_LIVE_DATA=1 npm run test:live` contacts all ten exchanges for public REST, spread and supported clock checks.

[MIT license](LICENSE)
