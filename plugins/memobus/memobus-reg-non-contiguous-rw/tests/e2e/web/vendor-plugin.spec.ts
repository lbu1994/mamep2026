import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, test } from "@playwright/test";
import {
  closeSettings,
  installExecutablePlugin,
  openPluginsSection,
} from "@mamep2026/e2e-web/helpers/manual-plugins";
import { readApplicationStorage } from "@mamep2026/e2e-fixtures/storage-helpers";

const localUrl = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}`;

test("vendor RTU contributions follow approval, disable, restart and uninstall", async ({
  page,
  baseURL,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const open = async () => {
    await page.goto(baseURL ?? localUrl);
    // 首屏 hydration 含 worker 导入等阶段，全量并发时可能超过默认 5s；与 plugin-authorization 保持一致。
    await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({
      timeout: 30000,
    });
    const connection = page
      .locator(".ant-modal-container")
      .filter({ hasText: "Connection Settings" });
    await expect(connection).toBeVisible();
    await connection.locator(".ant-modal-close").click();
    await expect(connection).toBeHidden();
    await groupTablesByType(page);
  };
  await open();
  const table = page.getByRole("button", {
    name: "Memobus registers · Non-Contiguous R/W",
    exact: true,
  });
  await expect(table).toHaveCount(0);
  await installExecutablePlugin(page, {
    pluginId: "memobus-reg-non-contiguous-rw",
    pluginName: "Memobus Register Non-contiguous R/W",
    executionMode: "same-process",
  });
  await expect(table).toBeVisible();
  const manager = await openPluginsSection(page);
  const row = manager
    .locator(".ant-listy-item")
    .filter({ hasText: "Memobus Register Non-contiguous R/W" });
  await row.getByRole("switch").click();
  await expect(row.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(table).toHaveCount(0);
  await expect
    .poll(async () => (await readApplicationStorage(page)).plugins)
    .toMatchObject({ plugins: [{ enabled: false }] });
  const disabled = (await readApplicationStorage(page)).plugins;
  await open();
  await expect(table).toHaveCount(0);
  await openPluginsSection(page);
  await expect(row.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await row.getByRole("switch").click();
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await closeSettings(page);
  await expect(table).toBeVisible();
  await openPluginsSection(page);
  await row.getByRole("button", { name: "Uninstall", exact: true }).click();
  const dialog = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" });
  await dialog.getByRole("button", { name: "Uninstall", exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(table).toHaveCount(0);
  await expect
    .poll(async () => (await readApplicationStorage(page)).plugins)
    .toMatchObject({ plugins: [] });
  await open();
  await expect(table).toHaveCount(0);
  await expect(page.locator(".ant-layout-header")).toContainText("Offline");
  expect(errors).toEqual([]);
  await info.attach("vendor-lifecycle", {
    body: JSON.stringify(
      { disabled, removed: (await readApplicationStorage(page)).plugins },
      null,
      2,
    ),
    contentType: "application/json",
  });
});

test("an online browser reads register 1000 after install and reconnects after the active plugin is removed", async ({
  page,
  baseURL,
}) => {
  await page.goto(new URL("/?mockTransport=1", baseURL ?? localUrl).href);
  const online = page.getByRole("button", { name: "Online · Disconnect" });
  // Mock 自动连接与首屏 hydration 在全量并发时可能超过默认 5s。
  await expect(online).toBeVisible({ timeout: 30000 });
  await installExecutablePlugin(page, {
    pluginId: "memobus-reg-non-contiguous-rw",
    pluginName: "Memobus Register Non-contiguous R/W",
    executionMode: "same-process",
  });
  const table = "Memobus registers · Non-Contiguous R/W";
  const pluginSection = page.locator(".sheet-sidebar__tool-section");
  await page.getByRole("button", { name: "Table list options" }).click();
  await expect(
    page.getByRole("menuitem", { name: table, exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await pluginSection
    .getByRole("button", { name: "Plugin table options" })
    .click();
  await page.getByRole("menuitem", { name: table, exact: true }).click();
  const pluginSheet = pluginSection
    .locator("li[data-sheet-id]")
    .filter({ hasText: table.toUpperCase() })
    .first();
  await expect(pluginSheet).toBeVisible();
  // 至少保留一个可见页签和两个待溢出的页签，确保下面确实覆盖 Tabs 的
  // overflow menu，而不是仅断言隐藏的 nav-more 节点存在。
  for (let index = 0; index < 2; index += 1) {
    await pluginSection
      .getByRole("button", { name: "Plugin table options" })
      .click();
    await page.getByRole("menuitem", { name: table, exact: true }).click();
  }
  await expect(page.locator(".mamep-header [aria-selected=true] .sheet-tab__label")).toHaveAttribute(
    "title", /Workspace › Plugin features › /,
  );
  const toolbar = page.locator(".register-table__summary:visible");
  await page.setViewportSize({ width: 1388, height: 737 });
  // 新表测得高度后会启用固定表头并重建表体，过早点击会丢失已打开的类型菜单。
  const activeTable = page.locator(".register-table-tabs .ant-tabs-content-active");
  await expect(activeTable.locator(".ant-table-header")).toBeVisible();
  await activeTable.getByRole("combobox", { name: "Type", exact: true }).first().click();
  const typeMenu = page.locator(".register-type-menu:visible");
  await expect(typeMenu.getByRole("menuitemcheckbox", { name: "Binary" })).toBeVisible();
  await expect(typeMenu.getByRole("menuitemcheckbox", { name: "Bool" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect.poll(() => toolbar.evaluate((element) => {
    const controls = element.querySelectorAll(".table-heading strong, .table-heading__details, .register-table__search, .table-toolbar__group button");
    const centers = Array.from(controls, control => {
      const rect = control.getBoundingClientRect();
      return rect.y + rect.height / 2;
    });
    return Math.max(...centers) - Math.min(...centers);
  })).toBeLessThanOrEqual(1);
  const nav = page.locator(".workspace-tabs > .ant-tabs-nav");
  const sizes = await nav.locator(".sheet-tab__label > svg").evaluateAll(icons =>
    icons.map(icon => icon.getBoundingClientRect().width));
  expect(sizes.length).toBeGreaterThan(1);
  expect(new Set(sizes)).toEqual(new Set([16]));

  // 保持桌面布局，验证窄桌面下的页签溢出菜单。
  await page.setViewportSize({ width: 1050, height: 737 });
  await page.getByRole("button", { name: "Switch tab" }).click();
  const overflowLabel = page.locator(".tab-search:visible button[aria-current=false]").first();
  await expect(overflowLabel).toBeVisible();
  const centers = await overflowLabel.evaluate(label => Array.from(
    label.querySelectorAll("svg, .sheet-tab__label"), item => {
      const box = item.getBoundingClientRect();
      return box.y + box.height / 2;
    },
  ));
  expect(centers).toHaveLength(2);
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.setViewportSize({ width: 1600, height: 900 });
  await groupTablesByType(page);
  await expect(
    pluginSection.getByRole("button", { name: table, exact: true }),
  ).toBeVisible();
  await expect(pluginSheet).toBeVisible();
  const address = `Address[DEC], row 1, table type ${table}`;
  await page.getByRole("button", { name: address }).click();
  await page.getByRole("textbox", { name: address }).fill("1000");
  await page.getByRole("textbox", { name: address }).press("Enter");
  const verifyRead = async () => {
    await page
      .getByRole("button", { name: "Read row 1, address 1000", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: `Data, row 1, address 1000, table type ${table}`,
      }),
    ).toHaveText("1234");
    await page.getByRole("tab", { name: "Comm Log" }).click();
    const log = page.getByRole("tabpanel", { name: "Comm Log" });
    await expect(log).toContainText("01 67 01 0D 00 01 03 E8 EA 6F");
    await expect(log).toContainText("01 67 01 0D 00 02 12 34 17 A6");
  };
  await verifyRead();
  await expect
    .poll(async () => (await readApplicationStorage(page)).workspace)
    .toMatchObject({
      sheets: expect.arrayContaining([
        expect.objectContaining({
          type: "memobus-reg-non-contiguous-rw:holding-register",
          open: true,
          rows: expect.arrayContaining([
            expect.objectContaining({ addressValue: 1000 }),
          ]),
        }),
      ]),
    });
  await page.reload();
  await verifyRead();
  await expect(pluginSheet).toBeVisible();
  const manager = await openPluginsSection(page);
  await manager.getByRole("button", { name: "Uninstall" }).click();
  await page
    .getByRole("dialog", { name: "Uninstall this plugin?" })
    .getByRole("button", { name: "Uninstall" })
    .click();
  await expect
    .poll(async () => (await readApplicationStorage(page)).plugins)
    .toMatchObject({ plugins: [] });
  await page.reload();
  await expect(online).toBeVisible();
  await expect(page.getByRole("tab", { name: `${table.toUpperCase()} 1` })).toHaveCount(
    0,
  );
  await page
    .getByRole("button", { name: "Connection Settings", exact: true })
    .click();
  const settings = page.getByRole("dialog", { name: "Connection Settings" });
  await settings.getByRole("button", { name: /disconnect$/i }).click();
  await settings.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(settings).toBeHidden();
  await expect(online).toBeVisible();
  await page.getByRole("tab", { name: "HOLDING REGISTERS 1" }).click();
  await page
    .getByRole("button", { name: "Read row 1, address 0", exact: true })
    .click();
  await page.getByRole("tab", { name: "Comm Log" }).click();
  await expect(page.getByRole("tabpanel", { name: "Comm Log" })).toContainText(
    "01 03 00 00 00 01 84 0A",
  );
});

test("multiple plugin tables can be grouped independently in Plugin features", async ({
  page,
  baseURL,
}) => {
  await page.goto(new URL("/?mockTransport=1", baseURL ?? localUrl).href);
  await installExecutablePlugin(page, {
    pluginId: "memobus-reg-non-contiguous-rw",
    pluginName: "Memobus Register Non-contiguous R/W",
    executionMode: "same-process",
  });
  const type = "Memobus registers · Non-Contiguous R/W";
  const section = page.locator(".sheet-sidebar__tool-section");
  const options = section.getByRole("button", { name: "Plugin table options" });
  const group = section
    .locator(".ant-menu-submenu")
    .filter({ has: page.getByRole("button", { name: type, exact: true }) });
  const add = group.getByRole("button", { name: type, exact: true });
  await add.click();
  await add.click();
  const instances = group.locator("li[data-sheet-id]");
  await expect(instances).toHaveText([`${type.toUpperCase()} 1`, `${type.toUpperCase()} 2`]);
  await expect(page.locator(".mamep-header [aria-selected=true] .sheet-tab__label")).toHaveText("MEMOBUS REGISTERS · NON-CONTIGUOUS R/W 2");
  await expect(page.locator(".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]")).toHaveCount(5);
  const title = group.locator(".sheet-sidebar__group-title");
  await title.click();
  await expect(instances.first()).toBeHidden();
  await title.click();
  await instances.first().click();
  await expect(
    page.getByRole("tab", { name: `${type.toUpperCase()} 1` }),
  ).toHaveAttribute("aria-selected", "true");
  // Change the plugin view independently of the grouped core tables.
  await options.click();
  await page
    .getByRole("menuitem", { name: "Show Flat List", exact: true })
    .click();
  await expect(section.locator(".sheet-sidebar__group-title")).toHaveCount(0);
  await expect(section.locator("li[data-sheet-id]")).toHaveText([
    `${type.toUpperCase()} 1`,
    `${type.toUpperCase()} 2`,
  ]);
  await expect(
    page.getByRole("button", { name: "New Table", exact: true }),
  ).toBeVisible();
});
