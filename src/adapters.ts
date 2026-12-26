import type { Benchmark } from "./catalog.js";
import type { Quote } from "./metrics.js";

interface Feed {
  client: {
    on(event: string, listener: (value: unknown) => void): unknown;
    closeAll(): void;
  };
  subscribe: () => unknown;
  event: "message" | "update";
  isTick: (value: unknown) => boolean;
}
export interface Adapter {
  book(): Promise<Quote>;
  time?: () => Promise<number>;
  feed(): Feed;
}

// Look for market data inside each SDK event, ignoring heartbeats and acks.
function priceAt(...path: (string | number)[]) {
  return (value: unknown) => {
    for (const key of path) {
      if (!value || typeof value !== "object") return false;
      value = (value as Record<string, unknown>)[key];
    }
    return Number.isFinite(Number(value)) && Number(value) > 0;
  };
}

function quote(bid: unknown, ask: unknown, ts?: number | string): Quote {
  return {
    bid: Number(bid),
    ask: Number(ask),
    ageMs: ts === undefined ? null : Date.now() - Number(ts),
  };
}

export async function adapter(
  { id, symbol }: Benchmark,
  timeout: number,
): Promise<Adapter> {
  const network = { timeout };
  switch (id) {
    case "gateio": {
      const { RestClient, WebsocketClient } = await import("gateio-api");
      const rest = new RestClient({}, network);
      return {
        async book() {
          const b = await rest.getSpotOrderBook({
            currency_pair: symbol,
            limit: 5,
          });
          return quote(b.bids[0]?.[0], b.asks[0]?.[0], b.update);
        },
        time: async () => (await rest.getServerTime()).server_time,
        feed() {
          const client = new WebsocketClient();
          return {
            client,
            event: "update",
            isTick: priceAt("result", "last"),
            subscribe: () =>
              client.subscribe(
                { topic: "spot.tickers", payload: [symbol] },
                "spotV4",
              ),
          };
        },
      };
    }
    case "kucoin": {
      const { SpotClient, WebsocketClient } = await import("kucoin-api");
      const rest = new SpotClient({}, network);
      return {
        async book() {
          const { data: b } = await rest.getTicker({ symbol });
          return quote(b.bestBid, b.bestAsk, b.time);
        },
        time: async () => (await rest.getServerTime()).data,
        feed() {
          const client = new WebsocketClient();
          return {
            client,
            event: "update",
            isTick: priceAt("data", "price"),
            subscribe: () =>
              client.subscribe("/market/ticker:" + symbol, "spotPublicV1"),
          };
        },
      };
    }
    case "coinbase": {
      const { CBAdvancedTradeClient, WebsocketClient } =
        await import("coinbase-api");
      const rest = new CBAdvancedTradeClient({}, network);
      return {
        async book() {
          const { pricebook: b } = await rest.getPublicProductBook({
            product_id: symbol,
            limit: 1,
          });
          return quote(b.bids[0]?.price, b.asks[0]?.price, Date.parse(b.time));
        },
        time: async () => Number((await rest.getServerTime()).epochMillis),
        feed() {
          const client = new WebsocketClient();
          return {
            client,
            event: "update",
            isTick: priceAt("events", 0, "tickers", 0, "price"),
            subscribe: () =>
              client.subscribe(
                { topic: "ticker", payload: { product_ids: [symbol] } },
                "advTradeMarketData",
              ),
          };
        },
      };
    }
    case "hyperliquid": {
      const { RestClient, WebsocketClient } =
        await import("@siebly/hyperliquid-api");
      const rest = new RestClient({}, network);
      return {
        async book() {
          const b = await rest.getOrderBook({ coin: symbol });
          return quote(b.levels[0][0]?.px, b.levels[1][0]?.px, b.time);
        },
        feed() {
          const client = new WebsocketClient();
          return {
            client,
            event: "message",
            isTick: priceAt("data", "levels", 0, 0, "px"),
            subscribe: () => client.subscribe({ type: "l2Book", coin: symbol }),
          };
        },
      };
    }
    case "kraken": {
      const { SpotClient, WebsocketClient } =
        await import("@siebly/kraken-api");
      const rest = new SpotClient({}, network);
      return {
        async book() {
          const { result } = await rest.getOrderBook({
            pair: "XBTUSD",
            count: 1,
          });
          const [b] = Object.values(result);
          return quote(
            b.bids[0]?.[0],
            b.asks[0]?.[0],
            Math.max(b.bids[0]?.[2], b.asks[0]?.[2]) * 1000,
          );
        },
        // Kraken reports whole seconds. Use the center of that second.
        time: async () =>
          (await rest.getServerTime()).result.unixtime * 1000 + 500,
        feed() {
          const client = new WebsocketClient();
          return {
            client,
            event: "message",
            isTick: priceAt("data", 0, "bid"),
            subscribe: () =>
              client.subscribe(
                { topic: "ticker", payload: { symbol: [symbol] } },
                "spotPublicV2",
              ),
          };
        },
      };
    }
    case "htx": {
      const { SpotClient, WebsocketClient, WS_KEY_MAP } =
        await import("@siebly/htx-api");
      const rest = new SpotClient({}, network);
      return {
        async book() {
          const { tick: b } = await rest.getMarketDepth({
            symbol,
            type: "step0",
          });
          return quote(b.bids[0]?.[0], b.asks[0]?.[0], b.ts);
        },
        time: async () => (await rest.getTimestamp()).data,
        feed() {
          const client = new WebsocketClient();
          return {
            client,
            event: "message",
            isTick: priceAt("tick", "close"),
            subscribe: () =>
              client.subscribe(
                "market." + symbol + ".ticker",
                WS_KEY_MAP.spotPublic,
              ),
          };
        },
      };
    }
    case "binance": {
      const { MainClient, WebsocketClient } = await import("binance");
      // Preserve HTTP status before the SDK maps errors to exchange codes.
      const rest = new MainClient({ parseExceptions: false }, network);
      return {
        async book() {
          const b = await rest.getOrderBook({ symbol, limit: 5 });
          return quote(b.bids[0]?.[0], b.asks[0]?.[0]);
        },
        time: () => rest.getServerTime(),
        feed() {
          const client = new WebsocketClient();
          return {
            client,
            event: "message",
            isTick: priceAt("b"),
            subscribe: () => client.subscribeSymbolBookTicker(symbol, "spot"),
          };
        },
      };
    }
    case "bybit": {
      const { RestClientV5, WebsocketClient } = await import("bybit-api");
      const rest = new RestClientV5({ throwExceptions: true }, network);
      return {
        async book() {
          const { result: b } = await rest.getOrderbook({
            category: "spot",
            symbol,
            limit: 1,
          });
          return quote(b.b[0]?.[0], b.a[0]?.[0], b.ts);
        },
        time: async () => (await rest.getServerTime()).time,
        feed() {
          const client = new WebsocketClient();
          return {
            client,
            event: "update",
            isTick: priceAt("data", "lastPrice"),
            subscribe: () =>
              Promise.all(client.subscribeV5("tickers." + symbol, "spot")),
          };
        },
      };
    }
    case "okx": {
      const { RestClient, WebsocketClient } = await import("okx-api");
      const rest = new RestClient({ parse_exceptions: false }, network);
      return {
        async book() {
          const [b] = await rest.getOrderBook({ instId: symbol, sz: "1" });
          return quote(b.bids[0]?.[0], b.asks[0]?.[0], b.ts);
        },
        time: () => rest.getServerTime(),
        feed() {
          const client = new WebsocketClient();
          return {
            client,
            event: "update",
            isTick: priceAt("data", 0, "last"),
            subscribe: () =>
              Promise.all(
                client.subscribe({ channel: "tickers", instId: symbol }),
              ),
          };
        },
      };
    }
    case "bitget": {
      const { RestClientV3, WebsocketClientV2 } = await import("bitget-api");
      const rest = new RestClientV3({}, network);
      return {
        async book() {
          const { data: b } = await rest.getOrderBook({
            category: "SPOT",
            symbol,
            limit: "5",
          });
          return quote(b.b[0]?.[0], b.a[0]?.[0], b.ts);
        },
        time: async () => Number((await rest.getServerTime()).data.serverTime),
        feed() {
          const client = new WebsocketClientV2();
          return {
            client,
            event: "update",
            isTick: priceAt("data", 0, "lastPr"),
            subscribe: () => client.subscribeTopic("SPOT", "ticker", symbol),
          };
        },
      };
    }
  }
}
