import http from "node:http";
import { once } from "node:events";
import { gzipSync } from "node:zlib";
import { WebSocketServer } from "ws";

function reply(
  path,
  body,
  { bid = "60000", ask = "60001", age = 0, skew = 0 },
) {
  const time = Date.now() - age;
  const now = Date.now() + skew;
  const bids = [[bid, "1", time / 1000]],
    asks = [[ask, "1", time / 1000]];
  const levels = [[{ px: bid, sz: "1", n: 1 }], [{ px: ask, sz: "1", n: 1 }]];
  switch (path) {
    case "/api/v4/spot/order_book":
      return { bids, asks, update: time };
    case "/api/v4/spot/time":
      return { server_time: now };
    case "/api/v1/market/orderbook/level1":
      return { code: "200000", data: { bestBid: bid, bestAsk: ask, time } };
    case "/api/v1/timestamp":
      return { code: "200000", data: now };
    case "/api/v1/bullet-public":
      return {
        code: "200000",
        data: {
          token: "",
          instanceServers: [
            {
              endpoint: "wss://kucoin.invalid",
              protocol: "websocket",
              encrypt: true,
              pingInterval: 18000,
              pingTimeout: 10000,
            },
          ],
        },
      };
    case "/api/v3/brokerage/market/product_book":
      return {
        pricebook: {
          bids: [{ price: bid }],
          asks: [{ price: ask }],
          time: new Date(time).toISOString(),
        },
      };
    case "/api/v3/brokerage/time":
      return { epochMillis: String(now) };
    case "/info":
      switch (body.type) {
        case "allPerpMetas":
          return [{ universe: [{ name: "BTC", szDecimals: 5 }] }];
        case "spotMeta":
          return { tokens: [], universe: [] };
        case "perpDexs":
          return [null];
        case "l2Book":
          return { coin: "BTC", levels, time };
      }
      break;
    case "/0/public/Depth":
      return { error: [], result: { XXBTZUSD: { bids, asks } } };
    case "/0/public/Time":
      return { error: [], result: { unixtime: Math.floor(now / 1000) } };
    case "/market/depth":
      return { status: "ok", tick: { bids, asks, ts: time } };
    case "/v1/common/timestamp":
      return { status: "ok", data: now };
    case "/api/v3/depth":
      return { bids, asks };
    case "/api/v3/time":
      return { serverTime: now };
    case "/v5/market/orderbook":
      return { retCode: 0, result: { b: bids, a: asks, ts: time } };
    case "/v5/market/time":
      return { retCode: 0, time: now, result: { timeNano: String(now * 1e6) } };
    case "/api/v5/market/books":
      return { code: "0", msg: "", data: [{ bids, asks, ts: String(time) }] };
    case "/api/v5/public/time":
      return { code: "0", msg: "", data: [{ ts: String(now) }] };
    case "/api/v3/market/orderbook":
      return { code: "00000", data: { b: bids, a: asks, ts: String(time) } };
    case "/api/v3/market/time":
      return { code: "00000", data: { serverTime: String(now) } };
  }
  throw new Error("Unrecognized fixture: " + path);
}

function tick(host, msg) {
  const price = "60001";
  if (host.includes("gate"))
    return {
      channel: "spot.tickers",
      event: "update",
      result: { currency_pair: "BTC_USDT", last: price },
    };
  if (host.includes("kucoin"))
    return {
      type: "message",
      topic: msg.topic,
      subject: "trade.ticker",
      data: { price },
    };
  if (host.includes("coinbase"))
    return {
      channel: "ticker",
      events: [
        { type: "snapshot", tickers: [{ product_id: "BTC-USD", price }] },
      ],
    };
  if (host.includes("hyperliquid"))
    return { channel: "l2Book", data: reply("/info", { type: "l2Book" }, {}) };
  if (host.includes("kraken"))
    return {
      channel: "ticker",
      type: "snapshot",
      data: [{ symbol: "BTC/USD", bid: 60000, ask: 60001 }],
    };
  if (host.includes("huobi") || host.includes("htx"))
    return { ch: msg.sub, ts: Date.now(), tick: { close: 60001 } };
  if (host.includes("binance"))
    return { u: 1, s: "BTCUSDT", b: "60000", B: "1", a: price, A: "2" };
  if (host.includes("bybit"))
    return {
      topic: "tickers.BTCUSDT",
      type: "snapshot",
      data: { symbol: "BTCUSDT", lastPrice: price },
    };
  if (host.includes("okx"))
    return { arg: msg.args[0], data: [{ last: price }] };
  if (host.includes("bitget"))
    return { action: "snapshot", arg: msg.args[0], data: [{ lastPr: price }] };
  throw new Error("Unrecognized socket " + host);
}

export async function fixture(config = {}) {
  const requests = [],
    subscriptions = [],
    closeCodes = [],
    sockets = new Set();
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const path = req.url.split("?")[0];
    const body = raw ? JSON.parse(raw) : {};
    requests.push({
      path,
      body,
      url: req.url,
      headers: req.headers,
      method: req.method,
    });
    if (config.handle?.(path, res)) return;
    const data = reply(path, body, config);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  });
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws, req) => {
    const host = req.headers.host;
    ws.on("close", (code) => closeCodes.push(code));
    if (host.includes("kucoin"))
      ws.send(JSON.stringify({ type: "welcome", id: "1" }));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw);
      subscriptions.push({ host, msg });
      if (config.noTicks) {
        ws.send(JSON.stringify({ result: null, id: msg.id }));
        return;
      }
      const data = JSON.stringify(tick(host, msg));
      ws.send(msg.sub ? gzipSync(data) : data);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: server.address().port,
    requests,
    subscriptions,
    closeCodes,
    sockets,
    close() {
      wss.close();
      for (const s of sockets) s.destroy();
      server.close();
    },
  };
}
