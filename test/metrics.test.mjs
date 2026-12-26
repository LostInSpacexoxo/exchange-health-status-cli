import test from "node:test";
import assert from "node:assert/strict";
import { latency, clock, spread } from "../dist/metrics.js";

test("nearest ranks, slow requests, partial failure and total failure", () => {
  const values = Array.from({ length: 20 }, (_, i) => 20 - i);
  assert.deepEqual(latency(values, [], 20), {
    status: "ok",
    samples: 20,
    successful: 20,
    errors: [],
    p50Ms: 10,
    p95Ms: 19,
    maxMs: 20,
  });
  assert.equal(latency(values, [], 18).status, "degraded");
  assert.equal(latency([1], [{ kind: "sdk" }], 10).status, "degraded");
  const failed = latency([], [{ kind: "timeout" }], 10);
  assert.equal(failed.status, "down");
  assert.equal(failed.p50Ms, null);
});

test("clock boundaries are inclusive in both directions", () => {
  for (const sign of [-1, 1]) {
    for (const [ms, status] of [
      [499, "ok"],
      [500, "degraded"],
      [1999, "degraded"],
      [2000, "down"],
    ]) {
      assert.deepEqual(clock(sign * ms, 500, 2000), {
        status,
        skewMs: sign * ms,
      });
    }
  }
});

test("spread uses midpoint and keeps simultaneous warnings", () => {
  const result = spread({ bid: 99, ask: 101, ageMs: 501 }, 100, 500);
  assert.equal(result.bps, 200);
  assert.deepEqual(result.flags, ["wide", "stale"]);
  assert.equal(result.status, "degraded");
  assert.equal(
    spread({ bid: 101, ask: 100, ageMs: null }, 10, 500).status,
    "down",
  );
});
