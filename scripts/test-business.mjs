import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BUSINESS_TEST_PLAN } from "./lib/business-test-plan.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
for (const step of BUSINESS_TEST_PLAN) {
  console.log(`[business] ${step.package}`);
  const result = spawnSync(
    "pnpm",
    [
      "--filter",
      `@mamep2026/${step.package}`,
      "exec",
      "vitest",
      "run",
      ...step.files,
      "--maxWorkers=2",
    ],
    {
      cwd: root,
      stdio: "inherit",
      shell: process.platform === "win32",
    },
  );
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
}
