import { expect, type Page } from "../helpers/test";
import { join } from "node:path";

export const traceUrl = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

export async function createTraceForCurrentTable(page: Page) {
  await page.getByTestId("new-trace").click();
  const picker = page.getByRole("dialog", { name: /^(New Trace|新建数据追踪)$/ });
  await picker.getByRole("button", { name: /Current table|当前表/ }).click();
}

export async function shot(page: Page, key: string) {
  if (process.env.TRACE_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.TRACE_SCREENSHOTS, key + ".png"),
      animations: "disabled",
    });
}
export async function start(page: Page) {
  await page.goto(traceUrl);
  await expect(page.locator(".ant-layout-header")).toContainText("已连接", { timeout: 15000 });
  const names = ["A 相电压", "B 相电压", "C 相电压"];
  for (const [index, name] of names.entries()) {
    const editor = page
      .locator(
        '.register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key] [data-register-cell="name"]',
      )
      .nth(index);
    await expect(async () => {
      if ((await editor.getAttribute("role")) === "button") await editor.click();
      await expect(editor).toHaveJSProperty("tagName", "INPUT", { timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await editor.fill(name);
    await editor.press("Enter");
  }
  await createTraceForCurrentTable(page);
  const studio = page.locator(".ts-window");
  const button = (name: string) => studio.getByRole("button", { name, exact: true }).first();
  await button("添加通道").click();
  for (const name of names) await page.locator(".ts-choices").getByText(name, { exact: true }).click();
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  const input = studio.getByRole("spinbutton", { name: "采样周期" });
  await input.fill("40");
  await input.press("Enter");
  await page.evaluate(() => {
    const mock = (
      window as unknown as {
        __mamepMock: { setRegister: (n: number, value: number) => void };
      }
    ).__mamepMock;
    const origin = performance.now();
    function change() {
      const t = (performance.now() - origin) / 1000;
      for (let i = 0; i < 3; i++)
        mock.setRegister(i, Math.round(230 + 27 * Math.sin(4.5 * t + i * 2.094) + 3 * Math.cos(23 * t)));
      if (t < 45) requestAnimationFrame(change);
    }
    change();
  });
  await button("开始").click();
  await expect
    .poll(async () => Number(await studio.locator(".ts-status b").nth(1).innerText()), { timeout: 18000 })
    .toBeGreaterThan(95);
  return { studio, button };
}

export async function fileAction(studio: import("@playwright/test").Locator, name: string) {
  await studio.locator(".ts-file").click();
  await studio.page().getByRole("menuitem").filter({ hasText: name }).click();
}
