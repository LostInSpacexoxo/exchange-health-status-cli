import test from "node:test";
import assert from "node:assert/strict";
import { local } from "./run.mjs";

test("check emits machine-readable healthy, degraded and down reports", async (t) => {
  const mock = await local(t);
  const args = [
    "check",
    "--exchanges",
    "binance,okx",
    "--samples",
    "1",
    "--json",
  ];
  const healthy = JSON.parse(await mock.cli([...args, "--ws"]));
  assert.deepEqual(Object.keys(healthy).sort(), [
    "checkedAt",
    "results",
    "status",
  ]);
  assert.ok(Number.isFinite(Date.parse(healthy.checkedAt)));
  assert.equal(healthy.status, "ok");
  assert.equal(healthy.results.length, 2);
  const [binance] = healthy.results;
  assert.deepEqual(Object.keys(binance).sort(), [
    "clock",
    "exchange",
    "rest",
    "spread",
    "status",
    "symbol",
    "ws",
  ]);
  assert.equal(binance.symbol, "BTCUSDT");
  assert.equal(binance.rest.samples, 1);
  assert.equal(binance.ws.status, "ok");
  const degraded = JSON.parse(
    await mock.cli([...args, "--max-spread-bps", "0.1"], 1),
  );
  assert.equal(degraded.status, "degraded");
  assert.equal(degraded.results[0].ws.status, "skipped");
  const broken = await local(t, { ask: "30000" });
  assert.equal(JSON.parse(await broken.cli(args, 1)).status, "down");
});

test("bounded watch emits a JSON report per round and retains a prior failure", async (t) => {
  let first = true;
  const mock = await local(t, {
    handle(path, res) {
      if (path === "/api/v3/depth" && first) {
        first = false;
        res.end(JSON.stringify({ bids: [["60000"]], asks: [["50000"]] }));
        return true;
      }
    },
  });
  const lines = await mock.cli(
    [
      "watch",
      "--count",
      "2",
      "--interval-ms",
      "10",
      "--samples",
      "1",
      "--exchanges",
      "binance",
      "--json",
    ],
    1,
  );
  assert.deepEqual(
    lines
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).status),
    ["down", "ok"],
  );
});

test("exchanges, help and invalid flags do not probe", async (t) => {
  const mock = await local(t);
  const list = JSON.parse(await mock.cli(["exchanges", "--json"]));
  assert.equal(list.length, 10);
  assert.equal(list.find((x) => x.id === "hyperliquid").clock, false);
  assert.match(await mock.cli(["exchanges"]), /BTC_USDT/);
  assert.match(await mock.cli(["--help"]), /--ws/);
  for (const args of [
    ["unknown"],
    ["check", "--samples", "0"],
    ["check", "--exchanges", "other"],
    ["watch", "--interval-ms", "0"],
    ["check", "--count", "1"],
    ["check", "--unknown"],
  ]) {
    assert.equal(await mock.cli(args, 2), "");
  }
  assert.equal(mock.requests.length, 0);
});
