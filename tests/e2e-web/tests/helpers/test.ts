import { test as base } from "@playwright/test";
import { installWriteProbe } from "./autosave";

export type { Locator, Page } from "@playwright/test";
export { expect } from "@playwright/test";
export { waitForModalSettled } from "@mamep2026/e2e-fixtures/modal";

/**
 * 带写入探针的 test：每个页面在脚本运行前安装 IndexedDB 写入探针，供 waitForAutosave 使用。
 * 需要等待自动保存的用例应从本模块导入 test，而不是直接从 @playwright/test 导入。
 */
export const test = base.extend<{ autosaveProbe: void }>({
  autosaveProbe: [
    async ({ page }, use) => {
      await page.addInitScript(installWriteProbe);
      await use();
    },
    { auto: true },
  ],
});
