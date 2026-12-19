import { defineConfig } from "vitest/config";

// Resolve include paths from each plugin package's working directory.
// CLI file filters remain available for focused runs.
export default defineConfig({
  test: { include: ["src/**/*.test.ts", "tests/integration/**/*.test.ts"] },
});
