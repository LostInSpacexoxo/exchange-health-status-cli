import test from "node:test";
import assert from "node:assert/strict";
import { local } from "./run.mjs";
import { exchanges, check } from "../dist/index.js";

test("all real SDKs exercise public routes, default attribution and market subscriptions", async (t) => {
  const mock = await local(t);
  const report = await mock.check({
    samples: 3,
    ws: true,
    skewWarnMs: 1000,
    timeoutMs: 2500,
  });
  assert.equal(report.status, "ok", JSON.stringify(report));
  assert.equal(report.results.length, 10);
  assert.deepEqual(
    report.results.map((r) => r.exchange),
    exchanges.map((e) => e.id),
  );
  for (const r of report.results) {
    assert.equal(r.rest.samples, 3);
    assert.equal(r.rest.successful, 3);
    assert.deepEqual(r.rest.errors, []);
    assert.ok(
      0 <= r.rest.p50Ms &&
        r.rest.p50Ms <= r.rest.p95Ms &&
        r.rest.p95Ms === r.rest.maxMs,
    );
    assert.equal(r.spread.bid, 60000);
    assert.equal(r.spread.ask, 60001);
    assert.equal(r.spread.ageMs === null, r.exchange === "binance");
    assert.equal(
      r.clock.status,
      r.exchange === "hyperliquid" ? "unsupported" : "ok",
    );
    assert.equal(r.ws.status, "ok");
    assert.ok(r.ws.firstTickMs >= r.ws.connectMs && r.ws.connectMs > 0);
  }
  assert.equal(new Set(mock.subscriptions.map((s) => s.host)).size, 10);
  assert.equal(mock.closeCodes.length, 10);
  assert.ok(
    mock.closeCodes.every((code) => code !== 1006),
    "Expected WS close frames",
  );
  assert.equal(mock.requests.length, 30 + 9 + 3 + 1); // books, clocks, asset metadata and KuCoin public bootstrap
  for (const r of mock.requests) {
    assert.equal(
      r.method,
      ["/info", "/api/v1/bullet-public"].includes(r.path) ? "POST" : "GET",
    );
    assert.doesNotMatch(
      Object.keys(r.headers).join(" "),
      /authorization|api-?key|signature/i,
    );
    assert.doesNotMatch(r.url, /signature|api-?key/i);
  }
  // These SDKs attach attribution to public requests. Compare with fresh
  // clients so no broker IDs or private signing material live in the fixture.
  for (const [pkg, name, path, header] of [
    ["gateio-api", "RestClient", "/api/v4/", "X-Gate-Channel-Id"],
    ["bitget-api", "RestClientV3", "/api/v3/market/", "X-CHANNEL-API-CODE"],
    ["bybit-api", "RestClientV5", "/v5/", "x-referer"],
  ]) {
    const sdk = await import(pkg);
    const expected = new sdk[name]().globalRequestOptions.headers[header];
    assert.ok(expected);
    const calls = mock.requests.filter((r) => r.path.startsWith(path));
    assert.equal(calls.length, 4);
    for (const { headers } of calls)
      assert.equal(headers[header.toLowerCase()], expected);
  }
});

test("clock drift in either direction and crossed, stale and wide books", async (t) => {
  const options = {
    samples: 1,
    exchanges: ["kucoin", "binance"],
    skewWarnMs: 200,
    skewFailMs: 1500,
  };
  const warn = await local(t, { age: 20000, skew: -900, ask: "61000" });
  const report = await warn.check(options);
  assert.equal(report.status, "degraded");
  assert.equal(report.results[0].clock.status, "degraded");
  assert.ok(report.results[0].clock.skewMs < 0);
  assert.deepEqual(report.results[0].spread.flags, ["wide", "stale"]);
  assert.deepEqual(report.results[1].spread.flags, ["wide"]);
  const fail = await local(t, { skew: 3000, ask: "50000" });
  for (const r of (await fail.check(options)).results) {
    assert.equal(r.clock.status, "down");
    assert.equal(r.spread.status, "down");
    assert.deepEqual(r.spread.flags, ["crossed"]);
  }
});

test("partial HTTP failure, SDK rejection and malformed prices", async (t) => {
  let attempt = 0;
  const mock = await local(t, {
    handle(path, res) {
      if (path === "/api/v3/depth" && attempt++ === 0)
        res.writeHead(503).end("unavailable");
      else if (path === "/v5/market/orderbook")
        res.end(JSON.stringify({ retCode: 10001, retMsg: "bad symbol" }));
      else if (path === "/api/v4/spot/order_book")
        res.end(JSON.stringify({ bids: [], asks: [] }));
      else return false;
      return true;
    },
  });
  const {
    results: [partial, sdk, bad],
  } = await mock.check({
    exchanges: ["binance", "bybit", "gateio"],
    samples: 2,
  });
  assert.equal(partial.status, "degraded");
  assert.deepEqual(partial.rest.errors, [{ kind: "http", statusCode: 503 }]);
  assert.equal(partial.rest.successful, 1);
  assert.equal(sdk.rest.status, "down");
  assert.equal(sdk.rest.errors[0].kind, "sdk");
  assert.equal(bad.rest.errors[0].kind, "invalid-data");
});

test("timeouts close hanging HTTP and WS even after subscription acknowledgement", async (t) => {
  const mock = await local(t, {
    noTicks: true,
    handle: (path) => path === "/api/v3/depth",
  });
  const {
    results: [r],
  } = await mock.check({
    exchanges: ["binance"],
    samples: 1,
    timeoutMs: 400,
    ws: true,
  });
  assert.equal(r.rest.errors[0].kind, "timeout");
  assert.equal(r.clock.status, "ok");
  assert.equal(mock.subscriptions.length, 1);
  assert.deepEqual(r.ws, { status: "down", error: { kind: "timeout" } });
});

test("invalid options are rejected before creating workers", async () => {
  for (const opts of [
    { samples: 0 },
    { ws: 1 },
    { exchanges: [] },
    { exchanges: ["foo"] },
    { timeoutMs: Infinity },
    { skewWarnMs: 3000 },
  ]) {
    await assert.rejects(check(opts), RangeError);
  }
});

test("every SDK preserves HTTP rate limits without leaking response bodies", async (t) => {
  const mock = await local(t, {
    handle(path, res) {
      res
        .writeHead(429, { "content-type": "application/json" })
        .end(JSON.stringify({ msg: "unused-placeholder" }));
      return true;
    },
  });
  const report = await mock.check({ samples: 1 });
  assert.equal(report.status, "down");
  for (const r of report.results) {
    assert.deepEqual(r.rest.errors, [{ kind: "http", statusCode: 429 }]);
    assert.equal(r.rest.p95Ms, null);
    if (r.exchange !== "hyperliquid")
      assert.deepEqual(r.clock.error, r.rest.errors[0]);
  }
});

test("slow successful book samples degrade REST health", async (t) => {
  const mock = await local(t, {
    handle(path, res) {
      if (path !== "/api/v3/depth") return false;
      setTimeout(
        () => res.end(JSON.stringify({ bids: [["60000"]], asks: [["60001"]] })),
        40,
      );
      return true;
    },
  });
  const report = await mock.check({
    samples: 2,
    maxP95Ms: 25,
    exchanges: ["binance"],
  });
  const [r] = report.results;
  assert.equal(r.rest.status, "degraded");
  assert.equal(r.rest.successful, 2);
  assert.ok(r.rest.p50Ms > 25 && r.rest.p95Ms >= r.rest.p50Ms);
  assert.equal(r.status, "degraded");
});
