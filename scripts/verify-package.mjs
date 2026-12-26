import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "exchange-health-"));
const npm = (args, cwd = process.cwd()) =>
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    cwd,
    encoding: "utf8",
  });
try {
  npm(["run", "build"]);
  const [tarball] = JSON.parse(
    npm(["pack", "--json", "--ignore-scripts", "--pack-destination", dir]),
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  npm(
    [
      "install",
      "--cache",
      join(dir, "cache"),
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      join(dir, tarball.filename),
    ],
    dir,
  );
  const bin = join(dir, "node_modules", ".bin", "exchange-health-status-cli");
  const help = execFileSync(bin, ["--help"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.match(help, /exchange-health-status-cli check/);
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict"
    import {check,exchanges} from "exchange-health-status-cli"
    assert.equal(typeof check,"function")
    assert.equal(exchanges.length,10)
  `,
    ],
    { cwd: dir, timeout: 10000 },
  );
  console.log("Tarball install, CLI help and ESM import passed.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
