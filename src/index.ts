import { Worker } from "node:worker_threads";
import type { Benchmark, Exchange } from "./catalog.js";
import type { Status } from "./metrics.js";
import { validate, type Options, type CheckOptions } from "./options.js";
import { worst, unavailable, type Probes } from "./probe.js";

export { exchanges, type Exchange } from "./catalog.js";
export { defaults, type CheckOptions } from "./options.js";
export type { Status, Failure } from "./metrics.js";
export interface Result extends Probes {
  exchange: Exchange;
  symbol: string;
  status: Status;
}
export interface Report {
  checkedAt: string;
  status: Status;
  results: Result[];
}

async function checkOne(
  benchmark: Benchmark,
  options: Options,
): Promise<Result> {
  // SDKs own their connection pools and reconnect timers. A worker gives each
  // check a hard lifetime, including DNS, bootstrap and incomplete handshakes.
  const worker = new Worker(new URL("./worker.js", import.meta.url), {
    workerData: { benchmark, options },
    stdout: true,
    stderr: true,
    execArgv: process.execArgv.filter((arg) => !arg.startsWith("--input-type")),
  });
  worker.stdout.resume();
  worker.stderr.resume();
  let watchdog: NodeJS.Timeout | undefined;
  try {
    const probes = await new Promise<Probes>((resolve) => {
      const fail = (kind: "sdk" | "timeout") =>
        resolve(unavailable(benchmark.clock, options.ws, { kind }));
      worker.once("error", () => fail("sdk"));
      worker.once("exit", () => fail("sdk"));
      worker.once("message", resolve);
      watchdog = setTimeout(
        () => fail("timeout"),
        5000 +
          (options.samples + Number(benchmark.clock) + Number(options.ws)) *
            options.timeoutMs,
      );
    });
    return {
      exchange: benchmark.id,
      symbol: benchmark.symbol,
      status: worst(Object.values(probes).map((p) => p.status)),
      ...probes,
    };
  } finally {
    clearTimeout(watchdog);
    await worker.terminate();
  }
}

export async function check(input: CheckOptions = {}): Promise<Report> {
  const { selected, options } = validate(input);
  const checkedAt = new Date().toISOString();
  const results = await Promise.all(
    selected.map((item) => checkOne(item, options)),
  );
  return { checkedAt, status: worst(results.map((r) => r.status)), results };
}
