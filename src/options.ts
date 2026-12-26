import { exchanges, type Exchange } from "./catalog.js";

export const defaults = Object.freeze({
  samples: 3,
  timeoutMs: 5000,
  maxP95Ms: 1000,
  skewWarnMs: 500,
  skewFailMs: 2000,
  maxSpreadBps: 10,
  maxAgeMs: 10000,
  ws: false as boolean,
});
export type Options = {
  [K in keyof typeof defaults]: (typeof defaults)[K] extends number
    ? number
    : boolean;
};
export type CheckOptions = Partial<Options> & {
  exchanges?: readonly Exchange[];
};

export function validate({
  exchanges: ids = exchanges.map((e) => e.id),
  ...overrides
}: CheckOptions) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    throw new RangeError("Expected distinct exchanges");
  const selected = ids.map((id) => {
    const item = exchanges.find((e) => e.id === id);
    if (!item) throw new RangeError("Unknown exchange");
    return item;
  });
  const options = { ...defaults, ...overrides };
  for (const [key, value] of Object.entries(options)) {
    if (!Object.hasOwn(defaults, key)) throw new RangeError("Unknown option");
    if (key === "ws") {
      if (typeof value !== "boolean")
        throw new RangeError("Expected a boolean for ws");
    } else if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value <= 0 ||
      (key !== "maxSpreadBps" && !Number.isSafeInteger(value))
    ) {
      throw new RangeError("Expected a positive value for " + key);
    }
  }
  if (options.samples > 100 || options.timeoutMs > 60000)
    throw new RangeError("Maximum 100 samples and 60000 ms timeout");
  if (options.skewWarnMs >= options.skewFailMs)
    throw new RangeError("Skew warning must be below failure threshold");
  return { selected, options };
}
