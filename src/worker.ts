import { parentPort, workerData } from "node:worker_threads";
import { adapter } from "./adapters.js";
import { probe } from "./probe.js";

const { benchmark, options } = workerData;
const sdk = await adapter(benchmark, options.timeoutMs);
parentPort!.postMessage(await probe(sdk, options));
