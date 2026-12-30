import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

async function closeModal(page: Page): Promise<void> {
  await page.waitForSelector(".ant-modal-container:visible", {
    timeout: 15000,
  });
  await page
    .locator(".ant-modal-container:visible .ant-btn")
    .filter({ hasText: "Cancel" })
    .evaluate((el) => (el as HTMLElement).click());
  await page
    .waitForSelector(".ant-modal-container:visible", {
      state: "hidden",
      timeout: 5000,
    })
    .catch(() => undefined);
}

async function openConnectionModal(page: Page): Promise<void> {
  await page
    .locator(".mamep-header")
    .getByRole("button", { name: "Connection Settings", exact: true })
    .click();
  await page.waitForSelector(".ant-modal-container:visible", { timeout: 5000 });
}

async function clickModalConnect(page: Page): Promise<void> {
  await page
    .locator(".ant-modal-container:visible .ant-btn")
    .filter({ hasText: "Connect" })
    .evaluate((el) => (el as HTMLElement).click());
}

test("mock startup skips Connection Settings and auto-connects", async ({
  page,
}) => {
  await openApp(page);

  // 启动即进主界面：不出现 Connection Settings 弹窗。
  await expect(page.locator(".ant-modal-container:visible")).toHaveCount(0);
  // 自动连接 mock：模拟设备名称、Online 状态、独立连接设置入口；动作文案不进入可见文本。
  const header = page.locator(".ant-layout-header");
  await expect(header).toContainText("Simulated device");
  await expect(header).toContainText("Online");
  await expect(header).not.toContainText("Disconnect");
  await expect(
    header.locator(".connection-cluster__button"),
  ).toHaveAccessibleName("Online · Disconnect");
  const target = header.getByRole("button", { name: "Connection Settings", exact: true });
  await expect(target).toBeVisible();
  await expect(target).toHaveAccessibleDescription("Simulated device · Modbus RTU · Online");
  await expect(target).toContainText("RTU");
  await expect(page.getByRole("button", { name: "Connection Settings", exact: true })).toHaveCount(1);
});

test("non-mock startup opens Connection Settings modal with RTU defaults", async ({
  page,
}) => {
  await page.goto(`http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/`);
  await page.waitForSelector(".ant-modal-container:visible", {
    timeout: 15000,
  });

  const modal = page.locator(".ant-modal-container:visible");
  await expect(modal).toContainText("Connection Settings");
  await expect(modal.getByRole("spinbutton", { name: "Retry count" })).toHaveValue("0");
  await expect(modal.getByText("100 ms", { exact: true })).toBeVisible();
  await expect(modal.getByText("Stop bits", { exact: true })).toBeVisible();
  await expect(modal.getByText("Flow control", { exact: true })).toBeVisible();
  // 从站地址已迁移为每表独立设置，不再属于连接设置。
  await expect(modal).not.toContainText("Slave Address");
  // 全局 Address Adjust 已移出核心：Connection Settings 不再有该选项。
  await expect(modal).not.toContainText("Address Adjust");
  // Rx Delay 已移除：Connection Settings 不再有该选项。
  await expect(modal).not.toContainText("Rx Delay");
  // Browser TCP remains visible, but the unsupported protocol cannot be selected.
  // Current shared-UI behavior renders only the selected protocol's parameters.
  await expect(modal.getByRole("radio", { name: "Modbus TCP" })).toBeDisabled();
  await expect(
    modal.getByRole("region", { name: "Modbus TCP" }),
  ).toHaveCount(0);
  await expect(modal).not.toContainText("Unavailable protocols stay visible");
  await modal.getByText("Modbus TCP", { exact: true }).hover();
  await expect(page.getByRole("tooltip")).toHaveText("Browsers cannot open a direct TCP connection.");
  await expect(modal).not.toContainText("Host / IP");
  await closeModal(page);
  await expect(page.locator(".mamep-header__device")).toHaveText("No device selected");
  await expect(page.getByRole("button", { name: /^Data, row 1,/ })).toHaveText("");
  await page.getByRole("tab", { name: "Messages" }).click();
  const started = page.locator(".log-row").filter({ hasText: "Application started." });
  await expect(started.locator(".log-row__level")).toHaveCSS("text-transform", "uppercase");
  await page.getByRole("tab", { name: "Comm Properties" }).click();
  await expect(page.locator(".comm-props__status")).toHaveCSS("text-transform", "uppercase");
});

test("register table has the fixed column set and full READ/WRITE labels", async ({
  page,
}) => {
  await openApp(page);

  const header = page.locator(".ant-table-thead");
  for (const label of [
    "No",
    "Name",
    "Address[DEC]",
    "Poll",
    "Read",
    "Data",
    "Write",
    "Type",
    "Comment",
  ]) {
    await expect(header).toContainText(label);
  }
  // No Status column.
  await expect(header).not.toContainText("Status");
  // Mock 模式下显示模拟设备；不出现 Modbus TCP。
  await expect(page.locator(".ant-layout-header")).toContainText("Simulated device");
  await expect(page.locator(".ant-layout-header")).not.toContainText(
    "Modbus TCP",
  );
});

test("disconnect and reconnect via Connection Settings, then read/write", async ({
  page,
}) => {
  await openApp(page);

  // 启动已自动连接：先断开，再走弹窗连接路径（保持 Connection Settings 流程覆盖）。
  await page
    .getByRole("button", { name: /Disconnect/ })
    .evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".ant-layout-header")).not.toContainText(
    "Disconnect",
  );
  await expect(
    page.locator(".connection-cluster__button"),
  ).toHaveAccessibleName("Offline · Connect");
  await expect(page.locator(".connection-cluster__button")).toContainText(
    "Offline",
  );

  // Preset the mock device register.
  await page.evaluate(() =>
    (
      window as unknown as {
        __mamepMock: { setRegister(a: number, v: number): void };
      }
    ).__mamepMock.setRegister(0x0001, 0x00ab),
  );

  // Add a row and enter an address.
  // 虚拟行按 key 错开落定，`.first()` 会在点击与填写之间漂移到其他行；全程按行号 1 定位。
  await page.keyboard.press("Control+i");
  const addressInput = page.locator(
    '[data-register-cell="address"][aria-label*=", row 1, "]',
  );
  await addressInput.click();
  await addressInput.fill("1");
  await addressInput.press("Enter");

  // Open connection settings and connect (mock needs no port selection).
  await openConnectionModal(page);
  await clickModalConnect(page);

  // Connected: top bar visibly shows Online only.
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 8000,
  });
  await expect(page.locator(".ant-layout-header")).not.toContainText(
    "Disconnect",
  );
  await expect(
    page.locator(".connection-cluster__button"),
  ).toHaveAccessibleName("Online · Disconnect");

  // Read: Data shows 00AB (hex).
  await page
    .getByRole("button", { name: /^Read row 1\b/ })
    .evaluate((el) => (el as HTMLElement).click());
  const dataInput = page.locator(
    '[data-register-cell="data"][aria-label*=", row 1, "]',
  );
  await expect(dataInput).toHaveText("00AB");

  // Comm Log tab shows request bytes in hex.
  await page
    .getByRole("tab", { name: "Comm Log" })
    .evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".comm-log__list")).toContainText(
    "01 03 00 01 00 01",
    { timeout: 5000 },
  );

  // Write: entering 12AB updates the mock device register.
  // 可编辑单元格在 Enter/blur 才提交到 store，WRITE 读的是已提交的 cellText，须先提交。
  await dataInput.click();
  await dataInput.fill("12AB");
  await dataInput.press("Enter");
  await page
    .getByRole("button", { name: /^Write row 1\b/ })
    .evaluate((el) => (el as HTMLElement).click());
  await expect
    .poll(async () =>
      page.evaluate(() =>
        (
          window as unknown as {
            __mamepMock: { getRegister(a: number): number | null };
          }
        ).__mamepMock.getRegister(0x0001),
      ),
    )
    .toBe(0x12ab);

  await expect(page.locator(".comm-log__list")).toContainText("01 10 00 01 00 01 02 12 AB");
});

test("connection controls fit their text on desktop and narrow screens", async ({page}) => {
  await page.goto(`http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/`);
  const dialog = page.getByRole("dialog", {name: "Connection Settings"});
  await expect(dialog.getByRole("button", {name: /Click to select serial port/i})).toBeVisible();
  await expect(dialog.getByRole("button", {name: "Cancel"}).locator("svg")).toBeVisible();
  for (const width of [1555, 390]) {
    await page.setViewportSize({width, height: 893});
    const sizes = await dialog.locator(".connection-settings__control :is(.ant-select, .ant-btn, .ant-input-number)").evaluateAll((elements) =>
      elements.map((el) => ({width: el.getBoundingClientRect().width, end: el.getBoundingClientRect().right})));
    expect(sizes.length).toBeGreaterThan(4);
    expect(Math.max(...sizes.map((box) => box.width)) - Math.min(...sizes.map((box) => box.width))).toBeLessThan(2);
    expect(Math.max(...sizes.map((box) => box.end)) - Math.min(...sizes.map((box) => box.end))).toBeLessThan(2);
    expect(Math.max(...sizes.map((box) => box.end))).toBeLessThan(width);
  }
});
