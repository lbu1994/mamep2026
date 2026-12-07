import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, test } from "@playwright/test";
import {
  closeSettings,
  installExecutablePlugin,
  openPluginsSection,
} from "./helpers/manual-plugins";
import { readApplicationStorage } from "@mamep2026/e2e-fixtures/storage-helpers";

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
    await page.goto(baseURL ?? "http://localhost:5173");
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
    name: "Read/write via 67H 010DH/010EH",
    exact: true,
  });
  await expect(table).toHaveCount(0);
  await installExecutablePlugin(page, {
    pluginId: "yaskawa-memobus-non-contiguous-rw",
    pluginName: "Memobus Non-contiguous R/W",
    executionMode: "same-process",
  });
  await expect(table).toBeVisible();
  const manager = await openPluginsSection(page);
  const row = manager
    .locator(".ant-listy-item")
    .filter({ hasText: "Memobus Non-contiguous R/W" });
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
  await page.goto(
    new URL("/?mockTransport=1", baseURL ?? "http://localhost:5173").href,
  );
  const online = page.getByRole("button", { name: "Online · Disconnect" });
  await expect(online).toBeVisible();
  await installExecutablePlugin(page, {
    pluginId: "yaskawa-memobus-non-contiguous-rw",
    pluginName: "Memobus Non-contiguous R/W",
    executionMode: "same-process",
  });
  await groupTablesByType(page);
  const table = "Read/write via 67H 010DH/010EH";
  await page.getByRole("button", { name: table, exact: true }).click();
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
          type: "yaskawa-memobus-non-contiguous-rw:holding-register",
          open: true,
          rows: expect.arrayContaining([
            expect.objectContaining({ addressValue: 1000 }),
          ]),
        }),
      ]),
    });
  await page.reload();
  await verifyRead();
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
  await expect(page.getByRole("tab", { name: `${table} Sheet 1` })).toHaveCount(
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
  await page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1" }).click();
  await page
    .getByRole("button", { name: "Read row 1, address 0", exact: true })
    .click();
  await page.getByRole("tab", { name: "Comm Log" }).click();
  await expect(page.getByRole("tabpanel", { name: "Comm Log" })).toContainText(
    "01 03 00 00 00 01 84 0A",
  );
});
