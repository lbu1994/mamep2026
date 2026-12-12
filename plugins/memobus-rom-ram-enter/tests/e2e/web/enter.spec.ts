import { expect, test, type Page } from "@playwright/test";
import {
  closeSettings,
  enterPluginArtifact,
  installPlugin,
  openPluginsSection,
  readPluginStore,
  vendorTablePluginId,
  vendorTablePluginName,
  vendorTablePluginPackage,
  vendorTableTitle,
} from "../helpers";

const localUrl = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}`;
const enterPluginId = "memobus_rom_ram_enter";
const enterPluginName = "Memobus ROM/RAM Enter";
const table = vendorTableTitle;

/** 从存储快照中读取 schemaVersion；结构不符时返回 undefined，由断言暴露。 */
function storedSchemaVersion(store: unknown): unknown {
  return typeof store === "object" && store !== null && "schemaVersion" in store
    ? store.schemaVersion
    : undefined;
}

/** 从存储快照中读取插件 ID；不合法记录直接忽略，不掩盖断言失败。 */
function storedPluginIds(store: unknown): string[] {
  if (typeof store !== "object" || store === null || !("plugins" in store)) {
    return [];
  }
  const plugins = store.plugins;
  if (!Array.isArray(plugins)) return [];
  return plugins.flatMap((plugin) => {
    if (
      typeof plugin !== "object" ||
      plugin === null ||
      !("manifest" in plugin)
    )
      return [];
    const manifest = plugin.manifest;
    if (
      typeof manifest !== "object" ||
      manifest === null ||
      !("id" in manifest) ||
      typeof manifest.id !== "string"
    )
      return [];
    return [manifest.id];
  });
}

async function openApp(page: Page, baseURL?: string): Promise<void> {
  await page.goto(new URL("/?mockTransport=1", baseURL ?? localUrl).href);
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByRole("button", { name: "Online · Disconnect" }),
  ).toBeVisible({ timeout: 30_000 });
}

async function installBoth(page: Page): Promise<void> {
  await installPlugin(page, {
    source: {
      name: `${vendorTablePluginId}.json`,
      mimeType: "application/json",
      buffer: Buffer.from(vendorTablePluginPackage),
    },
    pluginName: vendorTablePluginName,
  });
  await installPlugin(page, {
    filePath: enterPluginArtifact,
    pluginName: enterPluginName,
    sameProcess: true,
  });
}

async function openPluginTable(page: Page): Promise<void> {
  const section = page.locator(".sheet-sidebar__tool-section");
  await section.getByRole("button", { name: "Plugin table options" }).click();
  await page.getByRole("menuitem", { name: table, exact: true }).click();
  await expect(
    page.getByRole("tab", { name: `${table} Sheet 1` }),
  ).toHaveAttribute("aria-selected", "true");
}

async function addCoreSheet(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Table list options" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function clearCommLog(page: Page): Promise<void> {
  await page
    .locator(".bottom-panel:visible")
    .getByRole("button", { name: /Clear$/ })
    .click();
}

async function uninstallPlugin(page: Page, name: string): Promise<void> {
  const manager = await openPluginsSection(page);
  const row = manager.locator(".ant-listy-item").filter({ hasText: name });
  await row.getByRole("button", { name: "Uninstall", exact: true }).click();
  const dialog = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" });
  await dialog.getByRole("button", { name: "Uninstall", exact: true }).click();
  await expect(row).toHaveCount(0);
  await closeSettings(page);
}

test("安装两个插件后刷新仍存在，可卸载且不残留入口", async ({
  page,
  baseURL,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await openApp(page, baseURL);
  await installBoth(page);

  // 安装确认必须落盘：IndexedDB 中的插件存储保持 v0 且包含两个插件。
  await expect
    .poll(async () => {
      const store = await readPluginStore(page);
      return {
        schemaVersion: storedSchemaVersion(store),
        ids: storedPluginIds(store).sort(),
      };
    })
    .toEqual({
      schemaVersion: 0,
      ids: [enterPluginId, vendorTablePluginId].sort(),
    });

  // 刷新后从存储恢复，两个插件仍在插件管理列表中。
  await page.reload();
  await openApp(page, baseURL);
  const manager = await openPluginsSection(page);
  await expect(manager).toContainText(vendorTablePluginName);
  await expect(manager).toContainText(enterPluginName);
  await closeSettings(page);

  await openPluginTable(page);
  const visibleToolbar = page.locator(".register-table__summary:visible");
  await expect(
    visibleToolbar.getByRole("button", { name: "Enter ROM", exact: true }),
  ).toBeEnabled();
  await expect(
    visibleToolbar.getByRole("button", { name: "Enter RAM", exact: true }),
  ).toBeEnabled();

  // 卸载 Enter 插件：动作消失，插件表仍由另一个插件提供。
  await uninstallPlugin(page, enterPluginName);
  await expect(
    visibleToolbar.getByRole("button", { name: "Enter ROM", exact: true }),
  ).toHaveCount(0);
  await expect(
    visibleToolbar.getByRole("button", { name: "Enter RAM", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: `${table} Sheet 1` }),
  ).toBeVisible();
  await expect
    .poll(async () => storedPluginIds(await readPluginStore(page)))
    .toEqual([vendorTablePluginId]);

  // 卸载协议插件：插件表入口与被依赖的表类型一起消失。
  await uninstallPlugin(page, vendorTablePluginName);
  await expect(
    page.getByRole("button", { name: table, exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("tab", { name: `${table} Sheet 1` })).toHaveCount(
    0,
  );
  await expect
    .poll(async () => storedPluginIds(await readPluginStore(page)))
    .toEqual([]);

  await page.reload();
  await openApp(page, baseURL);
  const emptyManager = await openPluginsSection(page);
  await expect(emptyManager.locator(".ant-listy-item")).toHaveCount(0);
  await closeSettings(page);
  expect(errors).toEqual([]);
});

test("ROM/RAM Enter plugin adds actions to Memobus and core holding-register tables", async ({
  page,
  baseURL,
}) => {
  await openApp(page, baseURL);
  await installBoth(page);
  await openPluginTable(page);

  const visibleToolbar = page.locator(".register-table__summary:visible");
  const enterRom = visibleToolbar.getByRole("button", {
    name: "Enter ROM",
    exact: true,
  });
  const enterRam = visibleToolbar.getByRole("button", {
    name: "Enter RAM",
    exact: true,
  });
  await expect(enterRom).toBeEnabled();
  await expect(enterRam).toBeEnabled();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(enterRom).toBeInViewport();
  await expect(enterRam).toBeInViewport();
  expect(
    await visibleToolbar.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.setViewportSize({ width: 1600, height: 900 });

  // 目标表还包含核心保持寄存器表；动作按表类型出现，不需要插件表。
  await page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1" }).click();
  await expect(enterRom).toBeEnabled();
  await expect(enterRam).toBeEnabled();

  await uninstallPlugin(page, enterPluginName);

  // 卸载 Enter 插件后动作消失，插件表仍由另一个插件提供。
  await expect(
    page.getByRole("button", { name: "Enter ROM", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Enter RAM", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: `${table} Sheet 1` }),
  ).toBeVisible();
});

test("Enter ROM/RAM 在所有表类型上发送标准 FC10 帧", async ({
  page,
  baseURL,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await openApp(page, baseURL);
  await installBoth(page);
  await openPluginTable(page);

  const toolbar = page.locator(".register-table__summary:visible");
  const enterRom = toolbar.getByRole("button", {
    name: "Enter ROM",
    exact: true,
  });
  const enterRam = toolbar.getByRole("button", {
    name: "Enter RAM",
    exact: true,
  });
  await page.getByRole("tab", { name: "Comm Log" }).click();
  const log = page.getByRole("tabpanel", { name: "Comm Log" });

  // 插件表：连接级路由，标准 FC10 写 0900H=0（不再使用 67H/010E）。
  await clearCommLog(page);
  await enterRom.click();
  await expect(log).toContainText("01 10 09 00 00 01 02 00 00");

  await clearCommLog(page);
  await enterRam.click();
  await expect(log).toContainText("01 10 09 10 00 01 02 00 00");

  // 核心保持寄存器表：标准 FC10 写 0900H=0。
  await page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1" }).click();
  await clearCommLog(page);
  await expect(enterRom).toBeEnabled();
  await enterRom.click();
  await expect(log).toContainText("01 10 09 00 00 01 02 00 00");

  // 核心线圈表：仍按连接级 FC10 写寄存器，不落到基础表 FC0F。
  await addCoreSheet(page, "Coils · R/W");
  await expect(enterRom).toBeEnabled();
  await expect(enterRam).toBeEnabled();
  await clearCommLog(page);
  await enterRom.click();
  await expect(log).toContainText("01 10 09 00 00 01 02 00 00");
  await expect(log).not.toContainText("01 0F 09 00");

  // 只读输入寄存器表：设备级 Enter 仍可执行，不被基础表只读校验拒绝。
  await addCoreSheet(page, "Input registers · R");
  await expect(enterRom).toBeEnabled();
  await expect(enterRam).toBeEnabled();
  await clearCommLog(page);
  await enterRam.click();
  await expect(log).toContainText("01 10 09 10 00 01 02 00 00");

  expect(errors).toEqual([]);
});
