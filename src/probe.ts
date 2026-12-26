import type { Adapter } from "./adapters.js";
import type { Options } from "./options.js";
import {
  classify,
  clock,
  latency,
  spread,
  type Failure,
  type Status,
} from "./metrics.js";

type Failed = { status: "down"; error: Failure };
type Tick = { status: "ok"; connectMs: number; firstTickMs: number };
export interface Probes {
  rest: ReturnType<typeof latency>;
  clock: ReturnType<typeof clock> | Failed | { status: "unsupported" };
  spread: ReturnType<typeof spread> | Failed;
  ws: Tick | Failed | { status: "skipped" };
}

export function worst(statuses: string[]): Status {
  return statuses.includes("down")
    ? "down"
    : statuses.includes("degraded")
      ? "degraded"
      : "ok";
}
function failed(error: Failure): Failed {
  return { status: "down", error };
}

async function bounded<T>(run: () => Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  try {
    return await Promise.race([run(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
function elapsed(start: number) {
  return Math.round((performance.now() - start) * 100) / 100;
}

async function firstTick(sdk: Adapter, ms: number): Promise<Tick | Failed> {
  let feed: ReturnType<Adapter["feed"]> | undefined;
  const start = performance.now();
  let connectMs: number | undefined;
  try {
    feed = sdk.feed();
    const { client, event, isTick, subscribe } = feed;
    return await bounded(
      () =>
        new Promise<Tick>((resolve, reject) => {
          client.on("open", () => {
            connectMs ??= elapsed(start);
          });
          client.on("exception", reject);
          client.on("error", reject);
          client.on("close", () => reject(new Error("closed")));
          client.on(event, (message) => {
            if (connectMs !== undefined && isTick(message)) {
              resolve({ status: "ok", connectMs, firstTickMs: elapsed(start) });
            }
          });
          Promise.resolve(subscribe()).catch(reject);
        }),
      ms,
    );
  } catch (error) {
    return failed(classify(error));
  } finally {
    feed?.client.closeAll();
  }
}

async function checkClock(
  time: Adapter["time"],
  options: Options,
): Promise<Probes["clock"]> {
  if (!time) return { status: "unsupported" };
  try {
    const before = Date.now();
    const server = await bounded(time, options.timeoutMs);
    const midpoint = (before + Date.now()) / 2;
    if (!Number.isFinite(server) || server <= 0)
      return failed({ kind: "invalid-data" });
    return clock(
      Math.round(server - midpoint),
      options.skewWarnMs,
      options.skewFailMs,
    );
  } catch (error) {
    return failed(classify(error));
  }
}

export async function probe(sdk: Adapter, options: Options): Promise<Probes> {
  const times: number[] = [];
  const errors: Failure[] = [];
  let book: ReturnType<typeof spread> | undefined;
  for (let i = 0; i < options.samples; i++) {
    const start = performance.now();
    try {
      const quote = await bounded(sdk.book, options.timeoutMs);
      if (
        ![quote.ask, quote.bid].every((n) => Number.isFinite(n) && n > 0) ||
        (quote.ageMs !== null && !Number.isFinite(quote.ageMs))
      ) {
        errors.push({ kind: "invalid-data" });
        continue;
      }
      times.push(elapsed(start));
      const current = spread(quote, options.maxSpreadBps, options.maxAgeMs);
      // Preserve the worst book even if a later sample recovers.
      if (!book || current.status === worst([book.status, current.status]))
        book = current;
    } catch (error) {
      errors.push(classify(error));
    }
  }
  return {
    rest: latency(times, errors, options.maxP95Ms),
    spread: book ?? failed(errors[0]),
    clock: await checkClock(sdk.time, options),
    ws: options.ws
      ? await firstTick(sdk, options.timeoutMs)
      : { status: "skipped" },
  };
}

export function unavailable(
  hasClock: boolean,
  ws: boolean,
  error: Failure,
): Probes {
  return {
    rest: latency([], [error], 0),
    spread: failed(error),
    clock: hasClock ? failed(error) : { status: "unsupported" },
    ws: ws ? failed(error) : { status: "skipped" },
  };
}
