import { defineConfig } from "vitest/config";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const dependencies = resolve(
  import.meta.dirname,
  "../packages/plugin/plugin-ui/node_modules",
);
export default defineConfig({
  resolve: {
    alias: {
      ...Object.fromEntries(
        ["react", "react-dom", "antd"].map((id) => [
          id,
          resolve(dependencies, id),
        ]),
      ),
      "@ant-design/icons": resolve(
        import.meta.dirname,
        "../packages/presentation/ui/node_modules/@ant-design/icons",
      ),
      zod: resolve(
        import.meta.dirname,
        "../packages/plugin/plugin-api/node_modules/zod",
      ),
      "@mamep2026/plugin-sdk": resolve(dependencies, "@mamep2026/plugin-sdk"),
      "@mamep2026/plugin-api/sdk": createRequire(
        resolve(dependencies, "../package.json"),
      ).resolve("@mamep2026/plugin-api/sdk"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["plugins/*/tests/*.test.tsx", "plugins/*/*/tests/*.test.tsx"],
    setupFiles: ["plugins/page-test-setup.ts"],
    testTimeout: 15000,
  },
});
