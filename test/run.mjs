import { execFile } from "node:child_process";
import assert from "node:assert/strict";
import { fixture } from "./fixture.mjs";

export async function local(t, config = {}) {
  const mock = await fixture(config);
  t.after(() => mock.close());
  async function run(args, code = 0) {
    const { stdout, stderr, error } = await new Promise((resolve) => {
      execFile(
        process.execPath,
        ["--import", "./test/loopback.mjs", ...args],
        {
          env: { MOCK_PORT: mock.port, API_KEY: "unused-placeholder" },
          timeout: 12000,
        },
        (error, stdout, stderr) => resolve({ error, stdout, stderr }),
      );
    });
    assert.equal(error?.code ?? (error ? -1 : 0), code, stderr + stdout);
    assert.equal(mock.sockets.size, 0, "child exited with an open connection");
    assert.doesNotMatch(stdout + stderr, /unused-placeholder/);
    if (code !== 2) assert.equal(stderr, "");
    return stdout;
  }
  return {
    ...mock,
    cli: (args, code) => run(["dist/cli.js", ...args], code),
    async check(input) {
      return JSON.parse(
        await run([
          "--input-type=module",
          "-e",
          'import {check} from "./dist/index.js";console.log(JSON.stringify(await check(' +
            JSON.stringify(input) +
            ")))",
        ]),
      );
    },
  };
}
