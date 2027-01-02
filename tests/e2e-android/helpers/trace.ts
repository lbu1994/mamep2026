import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { expectNoConsoleErrors } from "../console-guard";
import { connectUsbSerial, openAppSession } from "./app";

export const test = base.extend<{ phone: Page }>({
  phone: async ({ browserName }, run) => {
    expect(browserName).toBe("chromium");
    const session = await openAppSession();
    try {
      await run(session.page);
    } finally {
      await session.close();
      expectNoConsoleErrors(session.consoleErrors);
    }
  },
});

export const signals = ["Sine", "Square", "Saw", "Triangle"];
export const action = (studio: Locator, name: string) =>
  studio.getByRole("button", { name, exact: true });

export async function newTrace(page: Page) {
  await page.getByRole("button", { name: "Open table list" }).click();
  await page.getByRole("region", { name: "Trace" }).getByTestId("new-trace").click();
  await page.getByRole("dialog", { name: "New Trace" }).getByRole("button", { name: /Current table/ }).click();
  const studio = page.locator(".ts-window").first();
  await expect(studio).toBeVisible();
  return studio;
}

export async function toolbarAction(studio: Locator, name: string) {
  const title = studio.locator(".ts-title");
  const button = action(title, name);
  if (!(await button.isVisible())) await action(title, "More").click();
  await button.click();
}

export async function fileAction(studio: Locator, name: string) {
  await toolbarAction(studio, "File");
  await studio.page().getByRole("menuitem").filter({ hasText: name }).click();
}

export async function openTraceMenu(studio: Locator, name: string) {
  await toolbarAction(studio, name);
  return studio.page().locator(".ts-modal .ant-modal:visible");
}

// ESP32 站号 200 的前四个只读寄存器共享一次 FC03 采样时刻，均为有符号 16 位。
async function addWaveRows(page: Page) {
  const slave = page.getByRole("combobox", { name: "Slave Address" });
  await slave.click();
  await slave.fill("200");
  await slave.press("Enter");
  await expect(page.getByRole("tabpanel").locator("header")).toContainText("200");
  for (const [index, name] of signals.entries()) {
    for (const [field, value] of [["name", name], ["address", String(index)]] as const) {
      const cell = page.locator(`[data-register-cell="${field}"]`).nth(index);
      await cell.click();
      await expect(cell).toBeEditable();
      await cell.fill(value);
      await cell.press("Enter");
      await expect(cell).toHaveText(value);
    }
    await page.getByRole("combobox", { name: "Type", exact: true }).nth(index).click();
    await page.getByRole("menuitemcheckbox", { name: "Signed Dec.", exact: true }).click();
    const scale = page.getByRole("menuitemcheckbox", { name: "Scale ×1", exact: true });
    await scale.click();
    await expect(scale).toBeHidden();
  }
}

export const sampleRows = (studio: Locator) => studio.locator("tbody tr[data-round]");
export const total = async (studio: Locator) =>
  Number((await studio.locator(".ts-status b").nth(1).innerText()).replaceAll(",", ""));

export async function startWaves(page: Page) {
  await connectUsbSerial(page);
  await addWaveRows(page);
  const studio = await newTrace(page);
  await studio.getByRole("button", { name: /Add channels/ }).first().click();
  const choices = page.locator(".ts-choices");
  for (const name of signals) await choices.getByText(name, { exact: true }).click();
  await expect(choices.getByText("signed", { exact: true })).toHaveCount(signals.length);
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  await expect(choices).toBeHidden();
  const settings = await openTraceMenu(studio, "Sampling settings");
  await settings.getByRole("spinbutton", { name: "Interval (ms)" }).fill("40");
  await settings.getByRole("spinbutton", { name: "Buffer size" }).fill("128");
  await action(settings, "Apply").click();
  await expect(settings).toBeHidden();
  await action(studio, "Start").click();
  await toolbarAction(studio, "Split");
  await expect(studio.locator(".ts-state")).toHaveText("Sampling");
  await expect.poll(() => total(studio), { timeout: 15_000 }).toBeGreaterThan(32);
  await expect(studio.locator("[data-signal] path")).toHaveCount(signals.length);
  await expect(sampleRows(studio).last().locator("td").nth(3)).toHaveText(/^(32767|-32768)$/);
  return studio;
}

export async function openHistory(studio: Locator, files: { name: string; buffer: Buffer }[]) {
  const page = studio.page();
  const windows = page.locator(".ts-window");
  const count = await windows.count();
  await fileAction(studio, "Open history");
  const dialog = page.locator(".ts-modal .ant-modal:visible");
  await dialog.locator("input[type=file]").setInputFiles(
    files.map((file) => ({ ...file, mimeType: file.name.endsWith(".csv") ? "text/csv" : "application/octet-stream" })),
  );
  await action(dialog, "Read preview").click();
  // WebView 内加载图标的退场动画可能暂时保留可访问名称前缀。
  await expect(dialog.getByRole("status")).toBeVisible();
  await dialog.getByRole("button", { name: /\bOpen analysis$/ }).click();
  await expect(windows).toHaveCount(count + 1);
  const offline = windows.last();
  await expect(offline.locator(".ts-state")).toHaveText("Offline analysis");
  await expect(action(offline, "Start")).toHaveCount(0);
  return offline;
}
