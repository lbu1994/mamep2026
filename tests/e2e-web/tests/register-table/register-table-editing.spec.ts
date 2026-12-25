import {
  addHoldingTable,
  openCommandMenu,
} from "@mamep2026/e2e-fixtures/register-menus";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";

const url = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;
const active = ".register-table-tabs .ant-tabs-content-active";

function cell(page: Page, row: number, key: string) {
  return page
    .locator(active)
    .locator(".ant-table-row")
    .nth(row)
    .locator(`[data-register-cell="${key}"]`);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1515, height: 833 });
  await page.addInitScript(() => {
    let text = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => text,
        writeText: async (value: string) => {
          text = value;
        },
      },
    });
  });
  await page.goto(url);
  // 首屏 hydration 含 worker 导入等阶段，全量并发时可能超过默认 5s。
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({
    timeout: 30000,
  });
});

test("cell menu edits individual fields and fits a scaled type and headers", async ({
  page,
}) => {
  const action = (name: string) =>
    page.getByRole("menuitem", { name, exact: true });
  for (const [key, value] of [
    ["name", "Speed"],
    ["address", "1000-1001"],
    ["comment", "rpm"],
    ["data", "ABCD 1234"],
  ] as const) {
    const field = cell(page, 0, key);
    await field.click();
    await field.fill(value);
    await field.click({ button: "right" });
    await action("Cut").click();
    await expect(field).toHaveText("");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      value,
    );
    await field.click({ button: "right" });
    await action("Paste").click();
    await expect(field).toHaveText(value);
    if (key === "comment") {
      await field.click({ button: "right" });
      await action("Clear").click();
      await expect(field).toHaveText("");
    }
  }
  const source = cell(page, 0, "type");
  await source.click();
  const picker = page.locator(".register-type-menu:visible");
  await picker
    .getByRole("menuitemcheckbox", { name: "Unsigned Dec.", exact: true })
    .click();
  await picker
    .getByRole("menuitemcheckbox", { name: "Scale ×0.0001", exact: true })
    .click();
  await source.click({ button: "right" });
  await expect(action("Cut")).toHaveCount(0);
  await expect(action("Clear")).toHaveCount(0);
  await action("Copy").click();
  const target = cell(page, 1, "type");
  await target.click({ button: "right" });
  await action("Paste").click();
  await expect(target).toContainText("Unsigned Dec. ×0.0001");
  await expect(
    page.getByRole("button", { name: "Comm", exact: true }),
  ).toBeVisible();
  const menu = await openCommandMenu(page, "Table");
  await expect(menu.getByRole("menuitem", { name: /Import/ })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: /Export/ })).toBeEnabled();
  await menu.getByRole("menuitem", { name: /Auto-fit Columns/ }).click();
  const labels = page
    .locator(active)
    .locator(
      ".register-table__column-title, .register-type-trigger > span:first-child, .register-type-select .ant-select-content",
    );
  await expect
    .poll(() =>
      labels.evaluateAll((nodes) =>
        nodes
          .filter((node) => node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.textContent),
      ),
    )
    .toEqual([]);
});

test("failed clipboard writes retain the source and invalid type pastes retain the type", async ({
  page,
}) => {
  const name = cell(page, 0, "name");
  await name.click();
  await name.fill("Keep this name");
  await name.press("Enter");
  await page.evaluate(() => {
    navigator.clipboard.readText = async () => "unsupported type";
    navigator.clipboard.writeText = async () => {
      throw new DOMException("Denied", "NotAllowedError");
    };
  });
  await name.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Cut", exact: true }).click();
  await expect(
    page.getByText("System clipboard is not available."),
  ).toBeVisible();
  await expect(name).toHaveText("Keep this name");
  const type = cell(page, 0, "type");
  await type.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Paste", exact: true }).click();
  await expect(
    page.getByText("Choose a type and scale supported by this row."),
  ).toBeVisible();
  await expect(type).toHaveText("HEX");
});

test("auto-fit includes the address caption and sort arrow on a coil table", async ({
  page,
}) => {
  await page.getByRole("button", { name: "COILS (R/W)", exact: true }).click();
  await expect(page.getByRole("tab", { name: "COILS 1", exact: true })).toBeVisible();
  const menu = await openCommandMenu(page, "Table");
  await menu.getByRole("menuitem", { name: /Auto-fit Columns/ }).click();
  const title = page
    .locator(active)
    .locator('th[data-column-key="address"] .register-table__column-title');
  await expect(title).toHaveText("Address[DEC]");
  // 切换表后表体在首帧后挂载，Auto-fit 会等表头就绪再应用；列宽随后经状态提交到 DOM。
  await expect
    .poll(() => title.evaluate((node) => node.scrollWidth <= node.clientWidth))
    .toBe(true);
});

test("address sorting physically reorders rows and survives undo, redo and reload", async ({
  page,
}) => {
  await addHoldingTable(page);
  const values = ["1000-1001", "", "9"];
  for (const [i, value] of values.entries()) {
    const address = cell(page, i, "address");
    await address.click();
    await address.fill(value);
    await address.press("Enter");
  }
  const ids = page.locator(active).locator(".ant-table-row");
  const initial = await ids.evaluateAll((rows) =>
    rows.slice(0, 3).map((row) => row.getAttribute("data-row-key")),
  );
  const header = page.locator(active).locator('th[data-column-key="address"]');
  await header.click();
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect(ids.first()).toHaveAttribute("data-row-key", initial[2]!);
  await expect(ids.nth(1)).toHaveAttribute("data-row-key", initial[0]!);
  await page.keyboard.press("Control+z");
  await expect(ids.first()).toHaveAttribute("data-row-key", initial[0]!);
  await expect(header).toHaveAttribute("aria-sort", "none");
  await page.keyboard.press("Control+y");
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect(ids.first()).toHaveAttribute("data-row-key", initial[2]!);
  await header.press("Enter");
  await expect(ids.first()).toHaveAttribute("data-row-key", initial[0]!);
  await expect(ids.nth(1)).toHaveAttribute("data-row-key", initial[2]!);
  await waitForAutosave(page);
  await page.reload();
  await expect(ids.nth(1)).toHaveAttribute("data-row-key", initial[2]!);
});

test("bottom tabs copy and export their own text and clear editable contents", async ({
  page,
}) => {
  const panel = page.locator(".bottom-panel");
  for (const tab of ["Messages", "Notes", "Comm Properties"]) {
    await panel.getByRole("tab", { name: tab, exact: true }).click();
    if (tab === "Notes")
      await panel.getByRole("textbox").fill("line one\n第二行");
    const clear = panel.getByRole("button", { name: /Clear/ });
    if (tab === "Comm Properties") await expect(clear).toHaveCount(0);
    const more = panel.getByRole("button", { name: "More actions" });
    await more.click();
    await page.getByRole("menuitem", { name: /Copy/ }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    if (tab === "Notes") expect(copied).toBe("line one\n第二行");
    else if (tab === "Messages")
      expect(copied).toContain("Application started.");
    else expect(copied).toBe(await panel.locator(".comm-props").innerText());
    await more.click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: /Export/ }).click();
    const file = await (await downloadPromise).path();
    if (!file) throw new Error("Missing export file");
    expect(await readFile(file, "utf8")).toBe(copied);
    if (tab === "Comm Properties") continue;
    await clear.click();
    if (tab === "Notes")
      await expect(panel.getByRole("textbox")).toHaveValue("");
    else await expect(panel.locator(".message-list .log-row")).toHaveCount(0);
  }
});
