/**
 * 宽表横向扫读与区域层级：
 * - 顶栏/侧栏/表格/底部面板使用不同语义表面；
 * - 表头、斑马纹、hover、选中逐级可辨，且 v6 虚拟表格的整行单元格保持同色；
 * - 1366px 与宽屏下 Address/Data 仍为等宽字体，范围子行保持独立从属层级；
 * - 深浅主题均使用同一套状态令牌。
 */
import { expect, test, type Page } from "@playwright/test";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await expect(
    page.locator(".connection-cluster__button[data-conn-state='connected']"),
  ).toBeVisible({ timeout: 15_000 });
}

async function resolveCssColor(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    const app = document.querySelector(".ant-app");
    if (!app) throw new Error("App theme is not mounted");
    app.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, token);
}

async function switchToDarkTheme(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .locator(".settings-modal .ant-segmented-item-label")
    .filter({ hasText: "Dark" })
    .first()
    .click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-mamep-theme",
    "dark",
  );
  await page.locator(".settings-modal .ant-modal-close").first().click();
  await expect(
    page.locator(".settings-modal"),
  ).toBeHidden();
}

test("读写与类型胶囊在不同宽度下保持行高，读取后数据右边缘不动", async ({ page }) => {
  await openApp(page);
  const card = page.locator(".register-table-tabs > .ant-tabs-body-holder");
  await expect(card).toHaveCSS("border-radius", "14px");
  const row = card.locator(".ant-tabs-content-active .ant-table-row[data-row-key]").first();
  const read = row.getByRole("button", { name: /^Read row 1\b/ });
  const write = row.getByRole("button", { name: /^Write row 1\b/ });
  const type = row.locator(".register-type-trigger");
  for (const [width, height, control] of [[1366, 39, 28], [1600, 45, 28], [390, 44, 36]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(row).toHaveCSS("height", height + "px");
    for (const button of [read, write, type]) {
      await expect(button).toHaveCSS("height", control + "px");
      await expect(button).toHaveCSS("border-radius", "999px");
      expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    for (const action of [read, write]) await expect(action).toHaveCSS("width", "56px");
  }
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(row).toHaveCSS("height", "39px");
  const data = row.locator('[data-column-key="data"] .register-table__editable-cell-value-wrap__text');
  // 切换布局时虚拟行会重建。在同一次页面执行中定位并测量，避免读到已脱离文档的节点。
  const rightEdge = async () => {
    return data.evaluateAll((elements) => {
      const rect = elements[0]?.getBoundingClientRect();
      if (elements.length !== 1 || !rect?.width) throw new Error("Expected one measured Data cell");
      return rect.right;
    });
  };
  // 读取前文本为空，高度可以为零，检查承载它的单元格是否可见。
  await expect(row.locator('[data-register-cell="data"]')).toBeVisible();
  const before = await rightEdge();
  await read.click();
  const result = row.getByRole("img", { name: "Read successful" });
  await expect(result).toBeVisible();
  await expect(result).toHaveCSS("width", "14px");
  expect(Math.abs(await rightEdge() - before)).toBeLessThan(1);
  await type.click();
  await expect(row.locator(".register-type-select")).toHaveCSS("border-radius", "999px");
  await page.keyboard.press("Escape");
});

test("只写寄存器读取失败后保留数值，重试仍只执行读取", async ({ page }) => {
  await openApp(page);
  await page.getByRole("tab", { name: "Comm Log", exact: true }).click();
  const clear = page.locator(".bottom-panel:visible").getByRole("button", { name: /Clear$/ });
  const row = page.locator(".ant-table-row[data-row-key]").filter({ hasText: "WriteOnly_01" });
  const data = row.locator('[data-register-cell="data"]');
  await data.click();
  await data.fill("00AB");
  await data.press("Enter");
  await expect(row.locator(".register-table__status-dot--dirty")).toBeVisible();
  const read = row.getByRole("button", { name: /^Read row / });
  // 通信日志使用虚拟列表，小高度面板只挂载最新几条。分别核对两次完整收发。
  const log = page.locator(".comm-log .log-row");
  for (const label of ["Read", "Retry"]) {
    await clear.click();
    await expect(log).toHaveCount(0);
    await expect(read).toHaveText(label);
    await read.click();
    await expect(log).toHaveCount(2);
    await expect(log.first()).toContainText("TX");
    await expect(log.first()).toContainText("01 03 02 00 00 01");
    await expect(log.last()).toContainText("RX");
    await expect(log.last()).toContainText("01 83 02");
    await expect(read).toHaveText("Retry");
    await expect(row.locator(".register-table__status-dot--error")).toBeVisible();
    await expect(data).toHaveText("00AB");
    await expect(row.getByRole("button", { name: /^Write row / })).toHaveText("Write");
  }
});

test("宽表行状态、区域层级和范围子行在深浅主题下保持清晰", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openApp(page);

  const table = page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-wrapper",
  );
  const rows = table.locator(".ant-table-tbody .ant-table-row[data-row-key]");
  const rowFill = (index: number) =>
    rows.nth(index).locator(".ant-table-cell").nth(3);

  // The sidebar, tab bar and content card each use their own theme surface.
  await expect(page.locator(".mamep-header")).toHaveCSS("background-color", await resolveCssColor(page, "--mamep-bg-app"));
  const sidebar = page.locator(".sheet-sidebar");
  await expect(sidebar).toHaveCSS("background-image", "none");
  await expect(sidebar).toHaveCSS("background-color", await resolveCssColor(page, "--mamep-bg-sidebar"));
  const bar = page.locator(".workspace-tabs > .ant-tabs-nav");
  const card = page.locator(".register-table-tabs > .ant-tabs-body-holder");
  const barFill = await resolveCssColor(page, "--mamep-tab-bar-bg");
  expect(barFill).not.toBe(await resolveCssColor(page, "--mamep-bg-app"));
  await expect(bar).toHaveCSS("background-color", barFill);
  await expect(card).toHaveCSS("background-color", await resolveCssColor(page, "--mamep-bg-panel"));
  await expect(page.locator(".register-table__summary:visible")).toHaveCSS("background-color", await resolveCssColor(page, "--mamep-table-row-bg"));
  await expect(page.locator(".bottom-panel")).toHaveCSS("background-color", await resolveCssColor(page, "--mamep-bg-bottom"));

  // 行状态按 基础 < 斑马纹 < hover < 选中 分层。
  const baseFill = await resolveCssColor(page, "--mamep-table-row-bg");
  const stripedFill = await resolveCssColor(
    page,
    "--mamep-table-row-striped-bg",
  );
  const hoverFill = await resolveCssColor(page, "--mamep-table-row-hover-bg");
  const selectedFill = await resolveCssColor(
    page,
    "--mamep-table-row-selected-bg",
  );

  await expect(rowFill(0)).toHaveCSS("background-color", baseFill);
  await expect(rowFill(1)).toHaveCSS("background-color", stripedFill);

  await rows.nth(4).hover();
  await expect(rowFill(4)).toHaveCSS("background-color", hoverFill);

  await rows.nth(2).locator("input[type='checkbox']").first().check();
  await page.mouse.move(0, 0);
  await expect(rowFill(2)).toHaveCSS("background-color", selectedFill);
  // 当前默认列集未启用 antd fixed 列；通过真实 sticky 类名验证冻结单元格继承行状态。
  await rowFill(2).evaluate((cell) =>
    cell.classList.add("ant-table-cell-fix-left"),
  );
  await expect(rowFill(2)).toHaveCSS("background-color", selectedFill);
  await rowFill(2).evaluate((cell) =>
    cell.classList.remove("ant-table-cell-fix-left"),
  );
  await expect
    .poll(async () =>
      rows
        .nth(2)
        .locator(".ant-table-cell")
        .evaluateAll((cells) => [
          ...new Set(
            cells.map((cell) => getComputedStyle(cell).backgroundColor),
          ),
        ])
        .then((colors) => colors.length),
    )
    .toBe(1);

  // Address / Data 继续使用数据字体角色。
  const addressFont = await rows
    .nth(0)
    .locator('[data-register-cell="address"]')
    .evaluate((el) => getComputedStyle(el).fontFamily);
  const dataFont = await rows
    .nth(0)
    .locator('[data-register-cell="data"]')
    .evaluate((el) => getComputedStyle(el).fontFamily);
  expect(addressFont.toLowerCase()).toContain("monospace");
  expect(dataFont.toLowerCase()).toContain("monospace");

  // 范围行展开后，子行使用独立从属底色与树状竖轨，行高不漂移。
  const first = rows.nth(0);
  const address = first.locator('[data-register-cell="address"]');
  await address.click();
  await address.fill("0-1");
  await address.press("Enter");
  await first.locator("button[aria-label='Expand row']").click();
  const childRow = table
    .locator(".ant-table-tbody .ant-table-row.register-table__row--child")
    .first();
  await expect(childRow).toBeVisible();

  const childFill = await resolveCssColor(page, "--mamep-table-child-bg");
  await expect(childRow.locator(".ant-table-cell").nth(3)).toHaveCSS(
    "background-color",
    childFill,
  );
  await expect(childRow).toHaveCSS("height", "39px");
  await expect(childRow.locator(".ant-table-cell").first()).not.toHaveCSS(
    "box-shadow",
    "none",
  );

  // 宽屏下同一行的所有单元格保持相同顶边，便于跨列追踪。
  await page.setViewportSize({ width: 1920, height: 1080 });
  const cellTops = await first
    .locator(".ant-table-cell")
    .evaluateAll((cells) => [
      ...new Set(
        cells.map((cell) => Math.round(cell.getBoundingClientRect().top)),
      ),
    ]);
  expect(cellTops).toHaveLength(1);

  // 深色主题切换后沿用同一状态语义，且与浅色值不同。
  await switchToDarkTheme(page);
  await page.mouse.move(0, 0);
  const darkBarFill = await resolveCssColor(page, "--mamep-tab-bar-bg");
  expect(darkBarFill).not.toBe(barFill);
  await expect(bar).toHaveCSS("background-color", darkBarFill);
  await expect(card).toHaveCSS("background-color", await resolveCssColor(page, "--mamep-bg-panel"));
  const darkBaseFill = await resolveCssColor(page, "--mamep-table-row-bg");
  const darkStripedFill = await resolveCssColor(
    page,
    "--mamep-table-row-striped-bg",
  );
  const darkChildFill = await resolveCssColor(page, "--mamep-table-child-bg");
  expect(darkBaseFill).not.toBe(baseFill);
  expect(darkStripedFill).not.toBe(stripedFill);
  expect(darkChildFill).not.toBe(childFill);

  await expect(childRow.locator(".ant-table-cell").nth(3)).toHaveCSS(
    "background-color",
    darkChildFill,
  );
  await expect(first).toHaveCSS("height", "45px");
});
