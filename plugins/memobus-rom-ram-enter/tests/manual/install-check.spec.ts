import { expect, test } from "@playwright/test";
import path from "node:path";

/** 先运行 `pnpm dev:slave`，再运行本用例；浏览器会实际打开并放慢操作。 */
const artifact = path.resolve(
  import.meta.dirname,
  "../../release/memobus_rom_ram_enter.json",
);

test("开发服务器：重置工作区后安装 release JSON", async ({ page }) => {
  // 文件选择由人工在系统对话框中完成，给足等待时间。
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    // React 开发模式下 antd 弹窗收起的已知告警，与插件安装链路无关。
    if (text.includes("flushSync was called from inside a lifecycle method")) {
      return;
    }
    errors.push(text);
  });

  await page.goto("/");
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({
    timeout: 30_000,
  });

  // 首屏连接配置弹窗会遮住界面，先关闭。
  const connection = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Connection Settings" });
  if (await connection.isVisible()) {
    await connection.locator(".ant-modal-close").click();
    await expect(connection).toBeHidden();
  }

  // 1. 重置工作区。
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.locator(".settings-modal");
  await expect(settings).toBeVisible();
  await settings.getByRole("tab", { name: "Workspace" }).click();
  await settings
    .getByRole("button", { name: "Reset Workspace", exact: true })
    .click();
  const resetConfirm = page.locator(".ant-popconfirm");
  await expect(resetConfirm).toBeVisible();
  await resetConfirm
    .getByRole("button", { name: "Reset", exact: true })
    .click();
  await expect(resetConfirm).toBeHidden();

  // 2. 通过设置页安装 release 目录中的插件包。
  await settings.getByRole("tab", { name: "Plugins" }).click();
  const manager = page.getByTestId("plugin-manager");
  await expect(manager).toBeVisible();
  // 不接管 filechooser：让系统文件对话框真实弹出，由人工选择 release 中的 JSON。
  console.log(`\n[人工操作] 请在系统文件对话框中选择：${artifact}\n`);
  await manager.getByRole("button", { name: "Install Plugin" }).click();

  // 人工选中文件后，应用会打开安装确认框；这里等待该结果。
  const installConfirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(installConfirm).toBeVisible({ timeout: 150_000 });
  await expect(installConfirm).toContainText("Memobus ROM/RAM Enter");
  await installConfirm
    .getByRole("button", {
      name: "Authorize same-process execution and install",
      exact: true,
    })
    .click();
  await expect(installConfirm).toBeHidden({ timeout: 20_000 });

  // 3. 安装成功：列表出现插件行，且存储写入成功。
  const row = manager
    .locator(".ant-listy-item")
    .filter({ hasText: "Memobus ROM/RAM Enter" });
  await expect(row).toBeVisible();
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");

  const stored = await page.evaluate(
    () =>
      new Promise<unknown>((resolve, reject) => {
        const request = indexedDB.open("mamep2026", 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const read = database
            .transaction("kv")
            .objectStore("kv")
            .get("plugins-v0");
          read.onsuccess = () => {
            database.close();
            resolve(read.result);
          };
          read.onerror = () => {
            database.close();
            reject(read.error);
          };
        };
      }),
  );
  expect(JSON.stringify(stored)).toContain("memobus_rom_ram_enter");

  // 留一点时间让人工观察结果。
  await page.waitForTimeout(2_000);
  expect(errors).toEqual([]);
});
