import { defineConfig } from "vitest/config";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const dependencies = resolve(
  import.meta.dirname,
  "../packages/plugin-ui/node_modules",
);
export default defineConfig({
  resolve: {
    alias: {
      ...Object.fromEntries(
        ["react", "react-dom", "antd", "@ant-design/icons", "zod"].map((id) => [
          id,
          resolve(dependencies, id),
        ]),
      ),
      "@mamep2026/plugin-api/sdk": createRequire(
        resolve(dependencies, "../package.json"),
      ).resolve("@mamep2026/plugin-api/sdk"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["plugins/*/tests/*.test.tsx"],
    setupFiles: ["plugins/page-test-setup.ts"],
    testTimeout: 15000,
  },
});
