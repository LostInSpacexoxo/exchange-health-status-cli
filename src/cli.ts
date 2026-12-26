#!/usr/bin/env node
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import {
  check,
  exchanges,
  defaults,
  type Exchange,
  type Report,
  type Failure,
} from "./index.js";
import { validate } from "./options.js";

const help = `exchange-health-status-cli 0.1.0

Usage
  exchange-health-status-cli check [options]
  exchange-health-status-cli watch [options] [--count N] [--interval-ms N]
  exchange-health-status-cli exchanges [--json]

Check and watch options
  --exchanges IDS       Comma-separated exchange IDs (default all)
  --samples N           Book samples per exchange (default 3, max 100)
  --timeout-ms N        Per SDK operation (default 5000, max 60000)
  --max-p95-ms N        REST warning threshold (default 1000)
  --skew-warn-ms N      Absolute clock warning (default 500)
  --skew-fail-ms N      Absolute clock failure (default 2000)
  --max-spread-bps N    Spread warning threshold (default 10)
  --max-age-ms N        Stale quote threshold (default 10000)
  --ws                  Include WebSocket connect and first tick
  --json                Print JSON (one report per watch round)

Watch waits 30000 ms between rounds and runs until interrupted unless bounded.
Exit codes  0 healthy, 1 unhealthy, 2 invalid arguments`;

function table(rows: string[][]) {
  const widths = rows[0].map((_, i) =>
    Math.max(...rows.map((row) => row[i].length)),
  );
  return rows
    .map((row) =>
      row
        .map((cell, i) => cell.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
function reason(e: Failure) {
  return e.kind === "http" ? "HTTP " + e.statusCode : e.kind;
}
function summary(report: Report) {
  return table([
    [
      "Exchange",
      "Symbol",
      "Status",
      "REST p50/p95/max ms",
      "Skew ms",
      "Spread bps",
      "WS open/tick ms",
    ],
    ...report.results.map(
      ({ exchange, symbol, status, rest, clock, spread, ws }) => {
        const errors = [...new Set(rest.errors.map(reason))];
        const times = [rest.p50Ms, rest.p95Ms, rest.maxMs]
          .map((n) => n?.toFixed(1) ?? "-")
          .join("/");
        return [
          exchange,
          symbol,
          status,
          [times, ...errors].join(" "),
          "skewMs" in clock
            ? String(clock.skewMs)
            : "error" in clock
              ? reason(clock.error)
              : "n/a",
          "bps" in spread
            ? [spread.bps.toFixed(2), ...spread.flags].join(" ")
            : reason(spread.error),
          ws.status === "ok"
            ? ws.connectMs.toFixed(1) + "/" + ws.firstTickMs.toFixed(1)
            : ws.status === "down"
              ? reason(ws.error)
              : "-",
        ];
      },
    ),
  ]);
}

function parse(args: string[]) {
  const [command, ...flags] = args;
  if (!["check", "watch", "exchanges"].includes(command)) throw new Error();
  const string = { type: "string" } as const;
  const { values: v } = parseArgs({
    args: flags,
    options: {
      json: { type: "boolean" },
      ...(command === "exchanges"
        ? {}
        : {
            ws: { type: "boolean" },
            exchanges: string,
            samples: string,
            "timeout-ms": string,
            "max-p95-ms": string,
            "skew-warn-ms": string,
            "skew-fail-ms": string,
            "max-spread-bps": string,
            "max-age-ms": string,
          }),
      ...(command === "watch" ? { count: string, "interval-ms": string } : {}),
    },
  });
  const count = Number(v.count ?? 1);
  const interval = Number(v["interval-ms"] ?? 30000);
  if (
    !Number.isSafeInteger(count) ||
    count <= 0 ||
    !Number.isSafeInteger(interval) ||
    interval <= 0 ||
    interval > 2147483647
  )
    throw new Error();
  const options = {
    exchanges:
      typeof v.exchanges === "string"
        ? (v.exchanges.split(",") as Exchange[])
        : undefined,
    samples: Number(v.samples ?? defaults.samples),
    timeoutMs: Number(v["timeout-ms"] ?? defaults.timeoutMs),
    maxP95Ms: Number(v["max-p95-ms"] ?? defaults.maxP95Ms),
    skewWarnMs: Number(v["skew-warn-ms"] ?? defaults.skewWarnMs),
    skewFailMs: Number(v["skew-fail-ms"] ?? defaults.skewFailMs),
    maxSpreadBps: Number(v["max-spread-bps"] ?? defaults.maxSpreadBps),
    maxAgeMs: Number(v["max-age-ms"] ?? defaults.maxAgeMs),
    ws: v.ws === true,
  };
  validate(options);
  return {
    command,
    json: v.json,
    options,
    count: command === "watch" && v.count === undefined ? Infinity : count,
    interval,
  };
}

async function main(args: string[]) {
  if (!args.length || args.includes("--help") || args.includes("-h")) {
    console.log(help);
    return 0;
  }
  let config;
  try {
    config = parse(args);
  } catch {
    console.error(
      "Invalid arguments. Run exchange-health-status-cli --help for usage.",
    );
    return 2;
  }
  const { command, json, options, count, interval } = config;
  if (command === "exchanges") {
    console.log(
      json
        ? JSON.stringify(exchanges)
        : table([
            ["Exchange", "Symbol", "REST", "Clock", "Spread", "WS"],
            ...exchanges.map((e) => [
              e.id,
              e.symbol,
              "yes",
              e.clock ? "yes" : "no",
              "yes",
              "yes",
            ]),
          ]),
    );
    return 0;
  }
  let exit = 0;
  for (let i = 0; i < count; i++) {
    if (i) await delay(interval);
    const report = await check(options);
    if (report.status !== "ok") exit = 1;
    if (!json && command === "watch")
      console.log(report.checkedAt, report.status);
    console.log(json ? JSON.stringify(report) : summary(report));
  }
  return exit;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch {
  console.error("Exchange check failed.");
  process.exitCode = 1;
}
