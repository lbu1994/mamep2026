import { expect, test } from "@playwright/test";
import {
  closeSettings,
  installExecutablePlugin,
  openPluginsSection,
} from "./helpers/manual-plugins";

const localUrl = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}`;

test("ROM/RAM Enter plugin adds actions to Memobus and core holding-register tables", async ({
  page,
  baseURL,
}) => {
  await page.goto(new URL("/?mockTransport=1", baseURL ?? localUrl).href);
  await expect(
    page.getByRole("button", { name: "Online · Disconnect" }),
  ).toBeVisible({ timeout: 30000 });

  await installExecutablePlugin(page, {
    pluginId: "memobus-reg-non-contiguous-rw",
    pluginName: "Memobus Register Non-contiguous R/W",
    executionMode: "same-process",
  });
  await installExecutablePlugin(page, {
    pluginId: "memobus_rom_ram_enter",
    pluginName: "Memobus ROM/RAM Enter",
    executionMode: "same-process",
  });

  const table = "Memobus registers · Non-Contiguous R/W";
  const pluginSection = page.locator(".sheet-sidebar__tool-section");
  await pluginSection
    .getByRole("button", { name: "Plugin table options" })
    .click();
  await page.getByRole("menuitem", { name: table, exact: true }).click();
  await expect(
    page.getByRole("tab", { name: `${table} Sheet 1` }),
  ).toHaveAttribute("aria-selected", "true");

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

  // 目标表还包含核心保持寄存器表；动作按表类型出现，不需要安川表。
  await page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1" }).click();
  await expect(enterRom).toBeEnabled();
  await expect(enterRam).toBeEnabled();

  const manager = await openPluginsSection(page);
  const row = manager
    .locator(".ant-listy-item")
    .filter({ hasText: "Memobus ROM/RAM Enter" });
  await row.getByRole("button", { name: "Uninstall", exact: true }).click();
  const dialog = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" });
  await dialog.getByRole("button", { name: "Uninstall", exact: true }).click();
  await expect(row).toHaveCount(0);
  await closeSettings(page);

  // 卸载 Enter 插件后动作消失，安川协议表仍由另一个插件提供。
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
