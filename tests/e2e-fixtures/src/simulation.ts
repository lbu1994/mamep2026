import { expect, type Frame, type Page } from "@playwright/test";

type Surface = Frame | Page;

export async function simulationButton(parent: Surface) {
  const settings = parent.locator(".settings-modal");
  if (!(await settings.isVisible()))
    await parent.locator(".app-settings-button").click();
  await settings.getByRole("tab", { name: /^(Workspace|工作区)$/ }).click();
  return settings.getByText(/^(Open simulation|进入仿真模式)$/);
}

export async function readSimulation(sim: Surface, expected: string) {
  await expect(sim.locator(".simulation-status")).toContainText(
    /Simulating|仿真中/,
    { timeout: 15000 },
  );
  await expect(sim.locator(".connection-target")).toHaveCount(0);
  expect(
    await sim.evaluate(() =>
      ["mamepHost", "__mamepMock", "__mamepAppStore"].filter(
        (key) => key in window,
      ),
    ),
  ).toEqual([]);
  const data = sim.locator('[data-register-cell="data"]:visible').nth(5);
  await sim
    .getByRole("button", { name: /^(Read row |读取第 )/ })
    .nth(5)
    .click();
  await expect(data).toHaveText(expected);
  await expect(
    sim.getByRole("img", { name: /Read successful|读取成功/ }).first(),
  ).toBeVisible();
}

export async function writeSimulation(sim: Surface, value: string) {
  await readSimulation(sim, "1500");
  const target = sim.locator('[data-register-cell="data"]:visible').nth(5);
  await target.dblclick();
  const editor = sim.locator('input[data-register-cell="data"]:visible');
  await editor.fill(value);
  await editor.press("Enter");
  await expect(target).toHaveText(value);
  await sim
    .getByRole("button", { name: /^(Write row |写入第 )/ })
    .nth(5)
    .click();
  await expect(
    sim.getByRole("img", { name: /Write successful|写入成功/ }).first(),
  ).toBeVisible();
  if (!(await sim.locator(".bottom-panel").isVisible())) {
    await sim.getByRole("button", { name: /Expand panel|展开面板/ }).click();
  }
  await expect(sim.getByText(/Write succeeded|写入成功/).first()).toBeVisible();
}
