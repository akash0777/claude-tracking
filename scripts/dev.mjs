import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const nextCli = require.resolve("next/dist/bin/next");
const child = spawn(
  process.execPath,
  [nextCli, "dev", ...process.argv.slice(2)],
  {
    env: { ...process.env, NEXT_DIST_DIR: ".next-dev" },
    stdio: "inherit",
  },
);

child.on("error", (error) => {
  console.error("Could not start the Next.js development server.", error);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});
