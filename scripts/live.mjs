import { execFileSync } from "node:child_process";

if (process.env.EXCHANGE_HEALTH_LIVE_DATA !== "1") {
  console.error(
    "Live requests are disabled. Set EXCHANGE_HEALTH_LIVE_DATA=1 to opt in.",
  );
  process.exitCode = 2;
} else {
  execFileSync(process.execPath, [process.env.npm_execpath, "run", "build"], {
    stdio: "inherit",
  });
  const { check } = await import("../dist/index.js");
  const report = await check();
  console.log(JSON.stringify(report, null, 2));
  if (report.results.length !== 10 || report.status !== "ok")
    process.exitCode = 1;
}
