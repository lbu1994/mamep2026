import { expect, type Page } from "@playwright/test";
import { connectDesktopTcp } from "@mamep2026/e2e-fixtures/desktop-app";
import { openCommandMenu } from "@mamep2026/e2e-fixtures/register-menus";
import { test } from "../tcp";
import type { WebView } from "../bridge";
import { cell, edit, readFirst, writeFirst } from "../ui";

async function connect(
  page: Page,
  port: number,
  reconnect: boolean,
  timeoutMs?: number,
) {
  const dialog = page.getByRole("dialog", { name: /^(Connection Settings|连接设置)$/ });
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveClass(/ant-zoom-(appear|enter)/);
  await dialog.getByText("Modbus TCP", { exact: true }).click();
  const toggle = dialog.getByRole("switch");
  await expect(toggle).toBeVisible();
  if ((await toggle.isChecked()) !== reconnect) await toggle.click();
  await expect(toggle).toBeChecked({ checked: reconnect });
  if (timeoutMs !== undefined)
    await dialog
      .getByRole("spinbutton", { name: /^(Timeout \(ms\)|超时（毫秒）)$/ })
      .fill(String(timeoutMs));
  await connectDesktopTcp(page, port);
}

test("FC03 and FC10 traverse the native socket with the selected Unit ID", async ({
  app,
  device,
}) => {
  device.registers.set(1, 0xabcd);
  await connectDesktopTcp(app, device.port);
  await edit(app, "address", "1");
  await readFirst(app, "ABCD");
  expect(device.requests[0]?.subarray(2).toString("hex")).toBe(
    "00000006010300010001",
  );

  const unit = app
    .locator(".table-toolbar:visible")
    .getByLabel(/^(Unit ID|单元 ID)$/);
  await unit.fill("9");
  await unit.press("Enter");
  device.registers.set(1, 0x3456);
  await readFirst(app, "3456");
  expect(device.requests[1]?.subarray(2).toString("hex")).toBe(
    "00000006090300010001",
  );
  await writeFirst(app, "12AB");
  await expect.poll(() => device.registers.get(1)).toBe(0x12ab);
  expect(device.requests[2]?.subarray(2).toString("hex")).toBe(
    "000000090910000100010212ab",
  );
  await app.getByRole("button", { name: /Disconnect|断开/i }).click();
  await expect.poll(() => device.sockets.size).toBe(0);
  await expect(app.locator(".connection-cluster__button")).toHaveAttribute(
    "data-conn-state",
    "disconnected",
  );
});

test("cancel Read All while the first response is pending", async ({
  app,
  device,
}) => {
  // Keep the first request pending throughout the menu interaction.
  await connect(app, device.port, false, 30000);
  device.hold = true;
  for (let row = 0; row < 4; row++)
    await edit(app, "address", String(1 + row * 200), row);
  await (
    await openCommandMenu(app, "Comm")
  )
    .getByRole("menuitem", { name: /Read All|读取全表/ })
    .click();
  await expect.poll(() => device.requests.length).toBe(1);
  await (
    await openCommandMenu(app, "Comm")
  )
    .getByRole("menuitem", { name: /Cancel|取消读取/ })
    .click();
  device.release();
  await expect(app.locator(".bottom-panel")).toContainText(
    /Read All:.*[1-9]\d*\s+cancelled|读取全表：.*取消 [1-9]\d*/i,
  );
  const menu = await openCommandMenu(app, "Comm");
  await expect(menu.getByRole("menuitem", { name: /Read All|读取全表/ })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: /Cancel|取消读取/ })).toHaveCount(0);
  expect(device.requests).toHaveLength(1);
});

test("reconnect opens a new socket and displays a fresh value", async ({
  app,
  device,
}) => {
  device.registers.set(1, 0xabcd);
  await connect(app, device.port, true);
  await edit(app, "address", "1");
  await readFirst(app, "ABCD");
  device.registers.set(1, 0x4321);
  device.drop();
  await expect.poll(() => device.connections, { timeout: 10000 }).toBe(2);
  await expect(app.locator(".ant-layout-header")).toContainText(/Online|在线|已连接/);
  await readFirst(app, "4321");
});

test("without reconnect, losing TCP retains the previous data and stays interrupted", async ({
  app,
  device,
}) => {
  device.registers.set(1, 0xabcd);
  await connect(app, device.port, false);
  await edit(app, "address", "1");
  await readFirst(app, "ABCD");
  await app.clock.install();
  device.drop();
  const header = app.locator(".ant-layout-header");
  await expect(header).toContainText(/Interrupted|连接中断/);
  await app.clock.runFor(3000);
  await expect(header).toContainText(/Interrupted|连接中断/);
  expect(device.connections).toBe(1);
  await expect(cell(app, "data")).toHaveText("ABCD");
});

test("reconnect to a stopped server reports the native connection failure", async ({
  app,
  device,
}) => {
  await connect(app, device.port, true);
  await app.evaluate(() => {
    const webview: WebView = Reflect.get(window, "chrome").webview;
    webview.addEventListener("message", (event) => {
      if (event.data?.error?.code === "TCP_CONNECT_FAILED")
        document.documentElement.dataset.connectError = event.data.error.code;
    });
  });
  await device.stop();
  await expect(app.locator("html")).toHaveAttribute(
    "data-connect-error",
    "TCP_CONNECT_FAILED",
    { timeout: 15000 },
  );
  await expect(app.locator(".ant-layout-header")).toContainText(
    /Reconnect pending|Reconnecting|Connection failed|等待重连|重连中|连接失败/,
  );
  expect(device.connections).toBe(1);
});

test("reloading the app closes the old TCP session without automatically connecting", async ({
  app,
  device,
}) => {
  await connectDesktopTcp(app, device.port);
  await app.reload();
  await expect.poll(() => device.sockets.size).toBe(0);
  await expect(
    app.getByRole("dialog", { name: /^(Connection Settings|连接设置)$/ }),
  ).toBeVisible();
  await expect(app.locator(".connection-cluster__button")).toHaveAttribute(
    "data-conn-state",
    "disconnected",
  );
  expect(device.connections).toBe(1);
});
