import path from "node:path";
import {
  expect,
  test,
  waitForModalSettled,
  type Locator,
  type Page,
} from "@mamep2026/e2e-web/helpers/test";
import { installPluginFile } from "@mamep2026/e2e-web/helpers/manual-plugins";

test.use({ locale: "en-US" });

const url =
  "http://localhost:" +
  (process.env.MAMEP_E2E_PORT ?? 5173) +
  "/?mockTransport=1";
const manifestPath = path.resolve(
  import.meta.dirname,
  "../../../release/manifest.json",
);
const manifestName = "Yaskawa GA700 Inverter (MEMOBUS)";

function rows(page: Page) {
  return page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
  );
}

function column(row: Locator, key: string) {
  return row.locator('[data-column-key="' + key + '"]');
}

async function editCell(row: Locator, key: string, value: string) {
  const cell = row.locator('[data-register-cell="' + key + '"]');
  await cell.click();
  await cell.fill(value);
  await cell.press("Enter");
}

async function tableAction(page: Page, name: string) {
  await page.getByRole("button", { name: "Table", exact: true }).hover();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function requests(page: Page) {
  return page.evaluate(() => {
    const mock = (
      window as Window & {
        __mamepMock?: { getTraffic(): Array<{ direction: string }> };
      }
    ).__mamepMock;
    if (!mock) throw Error("Mock transport is required");
    return mock.getTraffic().filter((event) => event.direction === "request")
      .length;
  });
}

async function install(page: Page) {
  await page.goto(url);
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
  await installPluginFile(page, {
    filePath: manifestPath,
    pluginName: manifestName,
  });
}

test("installs the GA700 dictionary and exposes it in Device Manager", async ({
  page,
}) => {
  await install(page);
  await tableAction(page, "Device Manager");
  const manager = page.locator(".device-manager");
  await expect(manager).toBeVisible();
  const entry = manager.getByRole("button", {
    name: /Yaskawa GA700 Inverter/,
  });
  await expect(entry).toContainText("1.44.1");
  await entry.click();
  await expect(manager).toContainText("memobus-ga700-device");
  await expect(manager).toContainText("yaskawa");
  await expect(manager).toContainText("1339 registers");
  await expect(manager).toContainText("781");

  await manager
    .getByRole("tab", { name: "Registers", exact: true })
    .click();
  await manager
    .getByPlaceholder("Register or category")
    .fill("Control Method Selection");
  const definition = manager
    .locator("details")
    .filter({ has: page.locator("summary code", { hasText: /^\s*258\s*$/ }) });
  await expect(definition).toHaveCount(1);
  await expect(definition.locator("summary")).toContainText(
    "A1-02: Control Method Selection",
  );
  await expect(definition.locator("summary")).toContainText("unsigned");
  await definition.locator("summary").click();
  await expect(definition.locator("p").first()).toContainText(
    "Sets the control method for the drive application and the motor.",
  );
  await definition.getByRole("button", { name: "doc-a1-02" }).click();
  await expect(manager).toContainText("此控制模式用于以下用途或条件");
  await expect(manager).toContainText("0 : 无PG V/f 控制(V/f)");
  await expect(manager).toContainText("8 : EZ矢量控制(EZOLV)");
  expect(await requests(page)).toBe(0);
});

test("binds the device, matches typed rows and browses registers without communication", async ({
  page,
}) => {
  await install(page);
  await page.getByRole("button", { name: "Table", exact: true }).hover();
  await page.getByRole("menuitem", { name: /Select device/ }).hover();
  await page
    .getByRole("menuitem", {
      name: "Yaskawa GA700 Inverter · 1.44.1",
      exact: true,
    })
    .click();
  const preview = page.locator(".device-preview");
  await waitForModalSettled(preview);
  await preview
    .getByRole("button", {
      name: /^(Link only|Apply [0-9]+ changes?|Link device)$/,
    })
    .click();
  await expect(preview).toBeHidden();
  await page.keyboard.press("Escape");
  await page.mouse.move(1, 1);

  const row = rows(page).first();
  await editCell(row, "address", "258");
  await expect(column(row, "name")).toContainText(
    "A1-02: Control Method Selection",
  );
  await expect(column(row, "type")).toContainText("Unsigned Dec.");
  await expect(column(row, "comment")).toContainText("0: V/f Control");
  await expect(column(row, "comment")).toContainText("Default: 2");

  await editCell(row, "address", "512");
  await expect(column(row, "name")).toContainText(
    "C1-01: Acceleration Time 1 (s)",
  );
  await expect(column(row, "type")).toContainText("×0.1");
  await expect(column(row, "comment")).toContainText("Max: 6000");
  await expect(column(row, "comment")).toContainText("Default: 10");

  await editCell(row, "address", "64");
  await expect(column(row, "name")).toContainText(
    "U1-01: Frequency Reference (Hz)",
  );
  await expect(column(row, "type")).toContainText("×0.01");

  await editCell(row, "address", "3401");
  await expect(column(row, "name")).toContainText(
    "L9-37: Overcurrent Detection 1 (HC1) Operation Selection",
  );
  await expect(column(row, "comment")).toContainText("0: Invalid");
  await expect(column(row, "comment")).toContainText(
    "1: Continue operation (minor fault detected)",
  );

  await editCell(row, "address", "1");
  await expect(column(row, "name")).toContainText(
    "Run command, multi-function input command",
  );
  await expect(column(row, "type")).toContainText(/binary/i);
  await row.getByRole("button", { name: "Expand row" }).click();
  await expect(
    page
      .locator(".register-table-tabs .ant-tabs-content-active")
      .getByText("Multi-function input 8", { exact: true }),
  ).toBeVisible();

  const before = await requests(page);
  const rowCount = page
    .locator(".register-table-tabs .ant-tabs-content-active [data-row-count]")
    .first();
  const beforeRows = Number(await rowCount.getAttribute("data-row-count"));
  await tableAction(page, "Register Browser");
  const browser = page.locator(".device-browser");
  await browser.getByPlaceholder("Search").fill("C1-01");
  await browser
    .getByRole("checkbox", { name: /Acceleration Time 1/ })
    .first()
    .check();
  await browser
    .getByRole("button", { name: "Add 1 register", exact: true })
    .click();
  await expect(rowCount).toHaveAttribute(
    "data-row-count",
    String(beforeRows + 1),
  );
  expect(await requests(page)).toBe(before);
  expect(await requests(page)).toBe(0);
});
