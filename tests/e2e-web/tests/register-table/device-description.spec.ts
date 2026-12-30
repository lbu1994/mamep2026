import { resolve } from "node:path";
import { waitForAutosave } from "../helpers/autosave";
import {
  closeSettings,
  installPluginFile,
  openPluginsSection,
} from "../helpers/manual-plugins";
import {
  expect,
  test,
  waitForModalSettled,
  type Locator,
  type Page,
} from "../helpers/test";

const url =
  "http://localhost:" +
  (process.env.MAMEP_E2E_PORT ?? 5173) +
  "/?mockTransport=1";
const sample = resolve(
  import.meta.dirname,
  "../../../../docs/ref/device-examples/motor-monitor.device.json",
);
const current =
  "Motor rated current · Min: 0.5 · Max: Depends on CT ratio · Default: 10";
const states = "0: Stopped, 1: Running";

test.use({ locale: "en-US" });

function rows(page: Page) {
  return page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
  );
}

function column(row: Locator, key: string) {
  return row.locator('[data-column-key="' + key + '"]');
}

function cell(row: Locator, key: string) {
  return row.locator('[data-register-cell="' + key + '"]');
}

async function edit(row: Locator, key: string, value: string) {
  const input = cell(row, key);
  await input.click();
  await input.fill(value);
  await input.press("Enter");
}

async function selectType(page: Page, row: Locator, type: string) {
  await cell(row, "type").click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText(type, { exact: true })
    .click();
}

async function match(page: Page, address: string, name: string) {
  const row = rows(page).first();
  await edit(row, "address", address);
  await expect(column(row, "name")).toContainText(name);
  return row;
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

// A clipped label can pass both toBeVisible() and toContainText().
// Check the painted line against the cell's clipping box and hit-test its text.
async function readable(container: Locator, expected: string) {
  await expect(container).toContainText(expected);
  const result = await container.evaluate((cell, text) => {
    // React can split the unit and its parentheses into separate text nodes.
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const box = cell.getBoundingClientRect();
    let start = cell.textContent.indexOf(text);
    const range = document.createRange();
    let end = start + text.length;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      if (start >= 0 && start < length) range.setStart(node, start);
      start -= length;
      if (end > length) {
        end -= length;
        continue;
      }
      const owner = node.parentElement;
      if (!owner) break;
      range.setEnd(node, end);
      const rect = range.getBoundingClientRect();
      const left = Math.max(box.left, rect.left);
      const right = Math.min(box.right, rect.right);
      const top = Math.max(box.top, rect.top);
      const bottom = Math.min(box.bottom, rect.bottom);
      const hit = document.elementFromPoint(
        (left + right) / 2,
        (top + bottom) / 2,
      );
      return {
        readable:
          bottom - top >= rect.height * 0.85 &&
          right - left >= rect.width * 0.9 &&
          rect.height > 0 &&
          rect.width > 0 &&
          cell.contains(hit) &&
          (owner.contains(hit) || hit?.contains(owner) === true),
        textHeight: rect.height,
        visibleHeight: Math.max(0, bottom - top),
        textWidth: rect.width,
        visibleWidth: Math.max(0, right - left),
      };
    }
    return { readable: false, reason: "Text node not found" };
  }, expected);
  expect(result.readable, expected + " " + JSON.stringify(result)).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await page.goto(url);
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
  // The mock workspace seeds its first row with a scenario note.
  await edit(rows(page).first(), "comment", "");
});

async function tableAction(page: Page, name: string) {
  const trigger = page.getByRole("button", { name: "Table", exact: true });
  await trigger.hover();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
async function bind(page: Page, label: string) {
  const trigger = page.getByRole("button", { name: "Table", exact: true });
  await trigger.hover();
  await page.getByRole("menuitem", { name: /Select device/ }).hover();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
  const preview = page.locator(".device-preview");
  await waitForModalSettled(preview);
  await preview
    .getByRole("button", {
      name: /^(Link only|Apply [0-9]+ changes?|Link device)$/,
    })
    .click();
  await expect(preview).toBeHidden();
  await trigger.hover();
  await expect(
    page.getByRole("menuitem", { name: "Match All Registers", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.move(1, 1);
}

async function installSample({ page }: { page: Page }) {
  await installPluginFile(page, {
    filePath: sample,
    pluginName: "电机监测仪",
  });
  await bind(page, "Motor monitor · 1.2.0");
}

test.describe("Reference values", () => {
  test.beforeEach(installSample);
  test("Clicking the center, reference text and padding edits only the personal note", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    const area = column(row, "comment");
    const editor = area.locator('input[data-register-cell="comment"]');
    const reference = area.getByText(current, { exact: true });
    await area.click();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue("");
    await editor.fill("Test stand");
    await editor.press("Enter");
    await expect(cell(row, "comment")).toHaveAttribute(
      "data-committed-value",
      "Test stand",
    );
    await reference.click();
    await expect(editor).toHaveValue("Test stand");
    await editor.fill("Updated");
    await editor.press("Enter");
    await expect(cell(row, "comment")).toHaveAttribute(
      "data-committed-value",
      "Updated",
    );
    await area.click({ position: { x: 3, y: 4 } });
    await expect(editor).toHaveValue("Updated");
    await editor.fill("");
    await editor.press("Enter");
    await expect(area).toHaveText(current);
    expect(await requests(page)).toBe(0);
  });

  test("Address match puts the unit in Name, the scale in Type and leaves Data empty", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    await expect(column(row, "name")).toHaveText("Rated Current (A)");
    await expect(column(row, "type")).toContainText("×0.1");
    await expect(cell(row, "data")).toHaveAttribute("data-committed-value", "");
    await expect(row.locator("[data-column-key]")).toHaveCount(9);
    await expect(
      page.getByRole("columnheader", {
        name: /^(Access|Meaning|Description|Unit|Min|Max|Default)$/,
      }),
    ).toHaveCount(0);
    expect(await requests(page)).toBe(0);
  });

  test("The name editor excludes the unit", async ({ page }) => {
    const row = await match(page, "1000", "Rated Current");
    await cell(row, "name").click();
    await expect(cell(row, "name")).toHaveValue("Rated Current");
  });

  test("The unit is readable beside the name outside the editor", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    await readable(column(row, "name"), "(A)");
  });

  test("Comment contains the description, scaled minimum, text maximum and default exactly once", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    await expect(column(row, "comment")).toHaveText(current);
    await expect(cell(row, "comment")).toHaveAttribute(
      "data-committed-value",
      "",
    );
  });

  test("Device text is readable in Comment even when the user has no note", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    await readable(column(row, "comment"), "Motor rated current");
  });

  test("The full long reference text can be revealed from the visible Comment cell", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    const comment = column(row, "comment");
    await expect(comment).toHaveText(current);
    // Locator.hover() can scroll clipped content into view. Test the title
    // at the actual pointer position without changing the table layout.
    const title = await comment.evaluate((el) => {
      const trigger = el.hasAttribute("title")
        ? el
        : el.querySelector("[title]");
      if (!trigger) return null;
      const box = trigger.getBoundingClientRect();
      const cell = el.getBoundingClientRect();
      const x =
        (Math.max(box.left, cell.left) + Math.min(box.right, cell.right)) / 2;
      const y = box.top + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      return el.contains(hit)
        ? hit?.closest("[title]")?.getAttribute("title")
        : null;
    });
    expect(title).toBe(current);
  });

  test("Editing a personal comment never copies, replaces or saves the device text", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    const input = cell(row, "comment");
    await edit(row, "comment", "Bench note");
    await expect(input).toHaveAttribute("data-committed-value", "Bench note");
    await expect(column(row, "comment")).toContainText(current);
    await waitForAutosave(page);
    await page.reload();
    await expect(column(row, "comment")).toContainText(current);
    await input.click();
    await expect(input).toHaveValue("Bench note");
    await input.fill("");
    await input.press("Enter");
    await expect(column(row, "comment")).toHaveText(current);
  });

  test("A user note and secondary device text are both readable in the same row", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    await edit(row, "comment", "Bench");
    const comment = column(row, "comment");
    await readable(comment, "Bench");
    const description = comment.getByText(/Motor rated current/);
    // Secondary text is de-emphasized relative to the primary note, whether the
    // theme expresses that with a muted color or reduced opacity.
    const paint = (locator: Locator) =>
      locator.evaluate((el) => {
        const style = getComputedStyle(el);
        return `${style.color}/${style.opacity}`;
      });
    expect(await paint(description)).not.toBe(await paint(cell(row, "comment")));
    await readable(comment, "Motor rated current");
  });

  test("The reference range is informational and a representable lower value commits without a write", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    await edit(row, "data", "0.2");
    await expect(cell(row, "data")).toHaveAttribute(
      "data-committed-value",
      "0.2",
    );
    await expect(
      page.locator(".ant-message-error, .ant-modal:visible"),
    ).toHaveCount(0);
    expect(await requests(page)).toBe(0);
  });
});

test.describe("Enums and register lookup", () => {
  test.beforeEach(installSample);
  test("Enum choices only change Data and the full list stays in Comment", async ({
    page,
  }) => {
    const row = await match(page, "1005", "Run State");
    await expect(column(row, "comment")).toHaveText(states);
    await cell(row, "data").click();
    await expect(
      page.getByRole("option", { name: "0 · Stopped" }),
    ).toBeVisible();
    await page.getByRole("option", { name: "1 · Running" }).click();
    await expect(cell(row, "data")).toHaveAttribute(
      "data-committed-value",
      "1",
    );
    await expect(column(row, "data")).not.toContainText("Running");
    await expect(column(row, "comment")).toHaveText(states);
    expect(await requests(page)).toBe(0);
  });

  test("The enum list is readable in Comment outside Data editing", async ({
    page,
  }) => {
    const row = await match(page, "1005", "Run State");
    await readable(column(row, "comment"), states);
  });

  test("An unlisted enum value can be entered without sending a device request", async ({
    page,
  }) => {
    const row = await match(page, "1005", "Run State");
    await edit(row, "data", "42");
    await expect(cell(row, "data")).toHaveAttribute(
      "data-committed-value",
      "42",
    );
    expect(await requests(page)).toBe(0);
  });

  test("Address changes discard old reference text and retain the user's note", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    await edit(row, "comment", "Keep this");
    await match(page, "1005", "Run State");
    await expect(column(row, "comment")).toContainText(states);
    await expect(column(row, "comment")).not.toContainText("Default:");
    await edit(row, "address", "1900");
    await expect(column(row, "comment")).toHaveText("Keep this");
    await expect(column(row, "name")).not.toContainText("(A)");
  });

  test("A cross-language search and an alias both select the official name", async ({
    page,
  }) => {
    const row = rows(page).first();
    const name = cell(row, "name");
    await name.click();
    await name.fill("额定电流");
    const option = page.getByRole("option", {
      name: /1000.*Rated Current.*0\.1.*A/,
    });
    await expect(option).toBeVisible();
    await name.fill("FLC");
    await option.click();
    await expect(column(row, "address")).toHaveText("1000");
    await expect(column(row, "comment")).toHaveText(current);
  });

  test("The register browser title includes all reference information", async ({
    page,
  }) => {
    await tableAction(page, "Register Browser");
    const browser = page.locator(".device-browser");
    await browser.getByPlaceholder("Search").fill("FLC");
    const item = browser.getByText(/Rated Current/).first();
    await item.hover();
    expect(await item.getAttribute("title")).toContain(current);
  });

  test("Device details show the complete reference text after expanding a definition", async ({
    page,
  }) => {
    await tableAction(page, "Device Manager");
    const manager = page.locator(".device-manager");
    await manager.getByRole("tab", { name: "Registers", exact: true }).click();
    await manager.getByPlaceholder("Register or category").fill("1000");
    const details = manager
      .locator("details")
      .filter({ hasText: "Rated Current" });
    await details.locator("summary").click();
    await expect(details.locator("p")).toHaveText(current);
    await expect(details.locator("p")).toBeVisible();
  });
});

test.describe("Device workflows", () => {
  test.beforeEach(installSample);

  test("Filtering keeps one selection across categories and Escape restores toolbar focus", async ({
    page,
  }) => {
    const trigger = page.getByRole("button", { name: "Table", exact: true });
    await tableAction(page, "Register Browser");
    const browser = page.locator(".device-browser");
    const duplicates = browser.getByRole("checkbox", {
      name: /^Rated Current/,
    });
    await expect(duplicates).toHaveCount(2);
    await browser.getByText("Rated Current", { exact: true }).first().click();
    await expect(duplicates.last()).toBeChecked();
    const search = browser.getByRole("searchbox");
    await search.fill("Power");
    await expect(browser.getByRole("status")).toContainText(
      "Selected 1 · 1 hidden",
    );
    const rowCount = page
      .locator(".ant-tabs-content-active [data-row-count]")
      .first();
    const before = Number(await rowCount.getAttribute("data-row-count"));
    await browser
      .getByRole("button", { name: "Add 1 register", exact: true })
      .click();
    await expect(rowCount).toHaveAttribute(
      "data-row-count",
      String(before + 1),
    );
    await browser
      .getByRole("button", { name: "Add 1 register", exact: true })
      .press("Escape");
    await expect(browser).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await requests(page)).toBe(0);
  });

  test("The preview can reveal unchanged rows and cancel without applying selected fields", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    await edit(row, "name", "Bench current");
    await tableAction(page, "Match All Registers");
    const preview = page.locator(".device-preview");
    await waitForModalSettled(preview);
    const records = preview.locator("tbody tr");
    await expect(records).toHaveCount(1);
    await preview.getByText("All", { exact: true }).click();
    await expect.poll(() => records.count()).toBeGreaterThan(1);
    await preview.getByText("Custom fields", { exact: true }).click();
    await preview
      .getByRole("checkbox", { name: "1000 Name", exact: true })
      .check();
    await preview.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(preview).toBeHidden();
    await expect(cell(row, "name")).toHaveText("Bench current");
    expect(await requests(page)).toBe(0);
  });

  test("Keyboard focus tracks address suggestions without overwriting raw input", async ({
    page,
  }) => {
    const address = cell(rows(page).first(), "address");
    await address.click();
    await address.fill("100");
    const list = page.getByRole("listbox");
    await expect(list).toBeVisible();
    await expect(address).toHaveAttribute(
      "aria-controls",
      (await list.getAttribute("id")) ?? "",
    );
    await address.press("ArrowDown");
    const option = list.getByRole("option", { selected: true });
    await expect(option).toContainText("Rated Current");
    await expect(address).toHaveAttribute(
      "aria-activedescendant",
      (await option.getAttribute("id")) ?? "",
    );
    await address.press("Escape");
    await expect(address).toHaveValue("100");
    await expect(address).toHaveAttribute("aria-expanded", "false");
  });

  test("Narrow layouts keep the browser, catalog and read-only JSON reachable", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const browser = page.locator(".device-browser");
    await tableAction(page, "Register Browser");
    await expect(browser.getByRole("searchbox")).toBeInViewport();
    await browser.getByRole("button", { name: "Close", exact: true }).click();
    await tableAction(page, "Device Manager");
    const manager = page.locator(".device-manager");
    await manager.getByRole("button", { name: "Devices", exact: true }).click();
    await manager
      .getByRole("searchbox", { name: "Find device" })
      .fill("monitor");
    await manager.getByRole("button", { name: /Motor monitor/ }).click();
    await manager.getByRole("tab", { name: "JSON", exact: true }).click();
    await expect(manager.locator("pre:visible")).toContainText("motor-monitor");
    expect(
      await manager.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    expect(await requests(page)).toBe(0);
  });
});

test.describe("Ranges and bit details", () => {
  test.beforeEach(installSample);
  test("Matching a multi-word value creates one range with the correct width", async ({
    page,
  }) => {
    const row = await match(page, "1001", "Active Power");
    await expect(column(row, "address")).toHaveText("1001-1002");
    await expect(column(row, "type")).toContainText(/float/i);
    await row.getByRole("button", { name: "Expand row" }).click();
    await expect(column(rows(page).nth(1), "address")).toHaveText("1001");
    await expect(column(rows(page).nth(2), "address")).toHaveText("1002");
  });

  for (const [type, value] of [
    ["HEX", "0001"],
    ["Binary", "00000000 00000001"],
  ] as const) {
    test(type + " enum options follow the selected radix", async ({ page }) => {
      const row = await match(page, "1005", "Run State");
      await selectType(page, row, type);
      await cell(row, "data").click();
      await page
        .getByRole("option", { name: value + " · Running", exact: true })
        .click();
      await expect(cell(row, "data")).toHaveText(value);
      await expect(column(row, "comment")).toHaveText(states);
      expect(await requests(page)).toBe(0);
    });
  }

  test("Explicit ranges retain their endpoints and show individual word definitions", async ({
    page,
  }) => {
    const row = rows(page).first();
    await edit(row, "address", "1000-1003");
    await expect(column(row, "address")).toHaveText("1000-1003");
    await row.getByRole("button", { name: "Expand row" }).click();
    const children = page.locator(
      '.ant-tabs-content-active [data-row-key*=":c"]',
    );
    await expect(column(children, "address")).toHaveText([
      "1000",
      "1001",
      "1002",
      "1003",
    ]);
    await expect(column(children, "name")).toHaveText([
      "Rated Current (A)",
      "Active Power [0] (kW)",
      "Active Power [1] (kW)",
      "Status [0]",
    ]);
    await expect(column(children, "type")).toHaveText([
      "Unsigned Dec. ×0.1",
      "HEX",
      "HEX",
      "Binary",
    ]);
    await expect(column(children, "comment")).toHaveText([current, "", "", ""]);
  });

  for (const word of [0, 1]) {
    test(
      word === 0
        ? "Single-bit details show the defined name and enum"
        : "Both bits of a field share its range and complete enum",
      async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 1400 });
        const row = await match(page, "1003", "Status");
        await row.getByRole("button", { name: "Expand row" }).click();
        const child = rows(page).nth(1 + word);
        await expect(column(row, "type")).toHaveText("Binary");
        await expect(column(child, "type")).toHaveText("Binary");
        await child.getByRole("button", { name: "Expand row" }).click();
        const bits = page.locator(
          '.ant-tabs-content-active [data-row-key*=":b"]',
        );
        await expect(bits).toHaveCount(16);
        const expected =
          word === 0 ? states : "Bit 1–2: 0: Local, 1: Remote, 2: Automatic";
        for (const bit of word === 0 ? [0] : [1, 2]) {
          const target = bits.nth(15 - bit);
          await expect(column(target, "address")).toHaveText(
            1003 + word + " Bit " + bit,
          );
          await expect(column(target, "name")).toHaveText(
            word === 0 ? "Running" : "Control Mode [" + (bit - 1) + "]",
          );
          await expect(column(target, "comment")).toHaveText(expected);
        }
        await expect(column(bits.first(), "comment")).toHaveText("");
      },
    );
  }
});

async function openRowMenu(row: Locator) {
  await row
    .getByRole("checkbox", { name: /drag to reorder/i })
    .click({ button: "right" });
}

test.describe("Editing and row actions", () => {
  test.beforeEach(installSample);

  test("The row menu opens the linked documentation only when a reference exists", async ({
    page,
  }) => {
    const row = await match(page, "1005", "Run State");
    const doc = page.getByRole("menuitem", {
      name: "View Register Documentation",
    });
    await openRowMenu(row);
    await expect(
      page.getByRole("menuitem", { name: "Match Device Definition" }),
    ).toBeVisible();
    await expect(doc).toHaveCount(0);
    await page.keyboard.press("Escape");
    await match(page, "1000", "Rated Current");
    await openRowMenu(row);
    await doc.click();
    const manager = page.locator(".device-manager");
    await expect(
      manager
        .locator(".ant-select")
        .filter({ has: page.getByLabel("Document", { exact: true }) }),
    ).toContainText("Current");
    await expect(
      manager.getByText("Values are in amperes.", { exact: true }),
    ).toBeVisible();
  });

  test("Restoring a name clears its override and keeps the user note and reference values", async ({
    page,
  }) => {
    const row = await match(page, "1000", "Rated Current");
    await edit(row, "comment", "Keep this");
    await edit(row, "name", "Bench current");
    await expect(column(row, "name")).toHaveText("Bench current (A) *");
    await openRowMenu(row);
    await page
      .getByRole("menuitem", { name: "Restore name", exact: true })
      .click();
    await expect(column(row, "name")).toHaveText("Rated Current (A)");
    await expect(cell(row, "comment")).toHaveText("Keep this");
    await expect(column(row, "comment")).toContainText(current);
    expect(await requests(page)).toBe(0);
  });

  test("Enter and Tab keep partial addresses unless the user selects a candidate", async ({
    page,
  }) => {
    const row = rows(page).first();
    const address = cell(row, "address");
    for (const key of ["Enter", "Tab"]) {
      await address.click();
      await address.fill("100");
      await expect(
        page.getByRole("option", { name: /1000.*Rated Current/ }),
      ).toHaveAttribute("aria-selected", "false");
      await address.press(key);
      await expect(column(row, "address")).toHaveText("100");
      await expect(column(row, "comment")).toHaveText("");
    }
  });

  test("Escape dismisses suggestions and arrow selection applies the chosen address", async ({
    page,
  }) => {
    const row = rows(page).first();
    const address = cell(row, "address");
    await address.click();
    await address.fill("100");
    const option = page.getByRole("option", { name: /1000.*Rated Current/ });
    await expect(option).toBeVisible();
    await address.press("Escape");
    await expect(option).toBeHidden();
    await expect(address).toHaveValue("100");
    await address.fill("1000");
    await expect(option).toBeVisible();
    await address.press("ArrowDown");
    await expect(option).toHaveAttribute("aria-selected", "true");
    await address.press("Enter");
    await expect(column(row, "name")).toHaveText("Rated Current (A)");
    await expect(column(row, "comment")).toHaveText(current);
  });
});

test("Zero references survive formatting and the numeric maximum does not block a manual write", async ({
  page,
}) => {
  const plugin = await openPluginsSection(page);
  const device = {
    schemaVersion: 0,
    publisher: "demo",
    id: "range-example",
    name: "Range example",
    version: "1.0.0",
    addressSpaces: {
      main: {
        tableTypes: ["holding-register"],
        registers: [
          {
            id: "limit",
            name: "Limit",
            address: 10,
            dataType: "uint16",
            min: 0,
            max: 10,
            default: 0,
          },
        ],
      },
    },
  };
  await page.getByTestId("plugin-manifest-file-input").setInputFiles({
    name: "range-example.device.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(device)),
  });
  await page.getByRole("button", { name: "Install", exact: true }).click();
  await expect(plugin).toContainText(device.name);
  await closeSettings(page);
  await bind(page, "Range example · 1.0.0");
  const row = await match(page, "10", "Limit");
  await expect(column(row, "comment")).toHaveText(
    "Min: 0 · Max: 10 · Default: 0",
  );
  await expect(cell(row, "data")).toHaveAttribute("data-committed-value", "");
  await edit(row, "data", "11");
  await expect(cell(row, "data")).toHaveText("11");
  await expect(
    page.locator(".ant-message-error, .ant-modal:visible"),
  ).toHaveCount(0);
  expect(await requests(page)).toBe(0);
  await row.getByRole("button", { name: /^Write row / }).click();
  await expect.poll(() => requests(page)).toBe(1);
  await edit(row, "data", "3");
  await row.getByRole("button", { name: /^Read row / }).click();
  await expect(cell(row, "data")).toHaveText("11");
  expect(await requests(page)).toBe(2);
});
