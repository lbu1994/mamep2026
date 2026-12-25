import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { connectDesktopTcp } from "@mamep2026/e2e-fixtures/desktop-app";
import {
  groupTablesByType,
  openCommandMenu,
} from "@mamep2026/e2e-fixtures/register-menus";
import {
  readApplicationStorage,
  tamperStoredPlugin,
  waitForStoredPlugin,
} from "@mamep2026/e2e-fixtures/storage-helpers";
import {
  executableFixture,
  probeManifest,
  probeSource,
} from "@mamep2026/e2e-fixtures/storage-probe";
import { test } from "../tcp";
import { dismissConnection } from "@mamep2026/e2e-fixtures/winform";
import { closeSettings, edit, readFirst, settings, writeFirst } from "../ui";

async function install(
  page: Page,
  manifest: { name: string; id: string },
  source: string,
  mode: "isolated" | "same-process",
) {
  await settings(page, "Plugins");
  await page.getByTestId("plugin-manifest-file-input").setInputFiles({
    name: "plugin.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(executableFixture(manifest, source))),
  });
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: /Install this plugin\?|安装此插件？/ });
  await expect(confirm).toContainText(manifest.name);
  if (mode === "isolated")
    await expect(confirm).toContainText(/Isolated worker|隔离线程/);
  await confirm
    .getByRole("button", {
      name:
        mode === "isolated"
          ? /Install|安\s*装/
          : /^(Authorize same-process execution and install|授权同进程执行并安装)$/,
      exact: true,
    })
    .click();
  await expect(confirm).toBeHidden();
  await expect(
    pluginRow(page, manifest.name).getByRole("switch"),
  ).toBeChecked();
  await waitForStoredPlugin(page, manifest.id);
}

function pluginRow(page: Page, name: string) {
  return page
    .getByTestId("plugin-manager")
    .locator(".ant-listy-item")
    .filter({ hasText: name });
}

test("isolated plugin cannot access application storage or the WinForm bridge and can be uninstalled after restart", async ({
  app,
  host,
}) => {
  await dismissConnection(app);
  let passed = false;
  app.on("console", (message) => {
    if (message.text() === "Read-only storage probe passed") passed = true;
  });
  const source = `
    if (globalThis.chrome?.webview || globalThis.mamepWinForm) throw new Error("WinForm bridge exposed");
    ${probeSource}`;
  await install(app, probeManifest, source, "isolated");
  await expect.poll(() => passed).toBe(true);
  const next = await host.restart();
  await dismissConnection(next);
  await settings(next, "Plugins");
  const row = pluginRow(next, probeManifest.name);
  await expect(row.getByRole("switch")).toBeChecked();
  await expect(next.locator('iframe[title="Plugin runtime"]')).toHaveCount(1);
  await row
    .getByRole("button", { name: /Uninstall|卸\s*载/ })
    .click();
  await next
    .locator(".ant-modal-container")
    .filter({ hasText: /Uninstall this plugin\?|卸载此插件？/ })
    .getByRole("button", { name: /Uninstall|卸\s*载/ })
    .click();
  await expect(row).toHaveCount(0);
  await expect(next.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
  await expect
    .poll(async () => (await readApplicationStorage(next)).plugins)
    .toMatchObject({ schemaVersion: 0, plugins: [] });
});

test("stored approval cannot authorize changed plugin source on restart", async ({
  app,
  host,
}) => {
  await dismissConnection(app);
  const manifest = {
    ...probeManifest,
    executionRequirements: {
      version: 0,
      requiredExecution: "same-process",
      reason: "Page access check",
    },
  };
  const source = `export const manifest = ${JSON.stringify(manifest)};
    export function activate(){ document.documentElement.dataset.approvedPlugin = "executed"; }`;
  await install(app, manifest, source, "same-process");
  await expect(app.locator("html")).toHaveAttribute(
    "data-approved-plugin",
    "executed",
  );
  await tamperStoredPlugin(app, "source", manifest.id);
  const next = await host.restart();
  await dismissConnection(next);
  await settings(next, "Plugins");
  const row = pluginRow(next, manifest.name);
  await expect(row.getByRole("switch")).not.toBeChecked();
  await expect(
    row.getByRole("button", { name: /^(Review permissions|确认权限)$/ }),
  ).toBeVisible();
  await expect(next.locator("html")).not.toHaveAttribute(
    "data-unapproved-plugin",
    "executed",
  );
  await expect(next.locator("html")).not.toHaveAttribute(
    "data-approved-plugin",
    "executed",
  );
});

async function adjust(page: Page, offset: number) {
  await (
    await openCommandMenu(page, "Table")
  )
    .getByRole("menuitem", { name: /Address Adjust|地址调整/ })
    .click();
  const dialog = page.getByRole("dialog", { name: /^(Address Adjust|地址调整)$/ });
  if (offset === 5) {
    await dialog
      .getByRole("combobox", { name: /^(Address Adjust|地址调整)$/ })
      .click();
    await page
      .getByText("tcp-routing-fixture:offset", { exact: true })
      .last()
      .click();
  } else {
    await dialog
      .getByLabel(/^(offset|偏移量)$/i, { exact: true })
      .fill(String(offset));
  }
  await expect(dialog.getByLabel(/^(offset|偏移量)$/i, { exact: true })).toHaveValue(
    String(offset),
  );
  await dialog.getByRole("button", { name: /^(Close|关闭)$/ }).click();
  await expect(dialog).toBeHidden();
}

test("a hot-installed TCP codec applies table offsets before native transmission", async ({
  app,
  device,
}) => {
  const url = new URL(
    "../../e2e-electron/fixtures/tcp-plugin.mjs",
    import.meta.url,
  );
  const entry: { manifest: { id: string; name: string } } = await import(
    url.href
  );
  device.registers.set(15, 42);
  device.registers.set(17, 43);
  await connectDesktopTcp(app, device.port);
  await install(
    app,
    entry.manifest,
    await readFile(url, "utf8"),
    "same-process",
  );
  await closeSettings(app);
  await groupTablesByType(app);
  const table = app.getByRole("button", { name: "TCP fixture", exact: true });
  await table.click();
  await adjust(app, 5);
  await edit(app, "address", "10");
  await readFirst(app, "002A");
  expect(device.requests[0]?.subarray(2).toString("hex")).toBe(
    "000000060141000f0001",
  );
  await writeFirst(app, "1234");
  await expect.poll(() => device.registers.get(15)).toBe(0x1234);
  expect(device.requests[1]?.subarray(2).toString("hex")).toBe(
    "000000080142000f00011234",
  );
  await adjust(app, 7);
  await readFirst(app, "002B");
  expect(device.requests.at(-1)?.subarray(2).toString("hex")).toBe(
    "00000006014100110001",
  );
  await settings(app, "Plugins");
  const toggle = pluginRow(app, entry.manifest.name).getByRole("switch");
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await closeSettings(app);
  await expect(table).toHaveCount(0);
});
