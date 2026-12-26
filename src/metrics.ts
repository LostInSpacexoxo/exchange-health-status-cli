export type Status = "ok" | "degraded" | "down";
export type Failure =
  | { kind: "http"; statusCode: number }
  | { kind: "timeout" | "network" | "sdk" | "invalid-data" };
export interface Quote {
  bid: number;
  ask: number;
  ageMs: number | null;
}

export function classify(error: unknown): Failure {
  const e = error as {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
    message?: unknown;
  } | null;
  const code = e?.response?.status ?? e?.status ?? e?.code;
  if (
    typeof code === "number" &&
    code >= 400 &&
    code < 600 &&
    Number.isInteger(code)
  )
    return { kind: "http", statusCode: code };
  // Some SDKs throw only the transport's message. Never return the message itself.
  const text = [code, e?.message, error]
    .filter((value) => typeof value === "string")
    .join(" ");
  if (/timeout|ETIMEDOUT|ECONNABORTED/i.test(text)) return { kind: "timeout" };
  if (/ECONN|ENOTFOUND|EAI_AGAIN|ENETUNREACH|socket hang up/.test(text))
    return { kind: "network" };
  return { kind: "sdk" };
}

export function latency(values: number[], errors: Failure[], maxP95Ms: number) {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p: number): number | null =>
    sorted[Math.ceil(p * sorted.length) - 1] ?? null;
  const p95Ms = rank(0.95);
  const status: Status =
    p95Ms === null
      ? "down"
      : errors.length || p95Ms > maxP95Ms
        ? "degraded"
        : "ok";
  return {
    status,
    samples: values.length + errors.length,
    successful: values.length,
    errors,
    p50Ms: rank(0.5),
    p95Ms,
    maxMs: rank(1),
  };
}
export function clock(skewMs: number, warnMs: number, failMs: number) {
  const status: Status =
    Math.abs(skewMs) >= failMs
      ? "down"
      : Math.abs(skewMs) >= warnMs
        ? "degraded"
        : "ok";
  return { status, skewMs };
}
export function spread(quote: Quote, maxSpreadBps: number, maxAgeMs: number) {
  const { bid, ask, ageMs } = quote;
  const bps = ((ask - bid) / ((bid + ask) / 2)) * 10000;
  const flags: ("crossed" | "wide" | "stale")[] = [];
  if (ask <= bid) flags.push("crossed");
  if (bps > maxSpreadBps) flags.push("wide");
  if (ageMs !== null && ageMs > maxAgeMs) flags.push("stale");
  const status: Status = ask <= bid ? "down" : flags.length ? "degraded" : "ok";
  return { ...quote, bps, flags, status };
}
