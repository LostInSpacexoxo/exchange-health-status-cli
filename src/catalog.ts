const benchmarks = {
  gateio: "BTC_USDT",
  kucoin: "BTC-USDT",
  coinbase: "BTC-USD",
  hyperliquid: "BTC",
  kraken: "BTC/USD",
  htx: "btcusdt",
  binance: "BTCUSDT",
  bybit: "BTCUSDT",
  okx: "BTC-USDT",
  bitget: "BTCUSDT",
} as const;
export type Exchange = keyof typeof benchmarks;
export const exchanges = Object.freeze(
  (Object.keys(benchmarks) as Exchange[]).map((id) =>
    Object.freeze({
      id,
      symbol: benchmarks[id],
      rest: true,
      clock: id !== "hyperliquid",
      spread: true,
      ws: true,
    }),
  ),
);
export type Benchmark = (typeof exchanges)[number];
