import { expect, test, type Page } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";

const url = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/`;

const activeRows = ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]";

async function openWorkspace(page: Page) {
  await page.goto(url);
  const settings = page.getByRole("dialog", { name: "Connection Settings" });
  await settings.getByRole("button", { name: "Cancel" }).click();
  await expect(settings).toBeHidden();
}

async function deleteOnlyTable(page: Page) {
  await page.locator(".sheet-sidebar li.sheet-item").click({ button: "right" });
  await page.locator(".ant-dropdown:visible").getByRole("menuitem", { name: "Delete" }).click();
  await page.locator(".ant-modal-container:visible .ant-btn-dangerous").click();
  await expect(page.locator(".register-table-empty")).toBeVisible();
}

test("an empty workspace supports undo, reload and creation without reusing numbers", async ({ page }) => {
  await openWorkspace(page);
  const items = page.locator(".sheet-sidebar li.sheet-item");
  const newTrace = page.getByRole("region", { name: "Trace", exact: true })
    .getByRole("button", { name: "New Trace" });
  const header = page.locator(".mamep-header [role=tab][aria-selected=true] .sheet-tab__label");
  await expect(items).toHaveText(["HOLDING REGISTERS 1"]);
  await expect(page.locator(".sheet-sidebar__group-head")).toHaveCount(4);
  await expect(header).toHaveAttribute("title", "Workspace › Register tables › HOLDING REGISTERS 1");
  await expect(header).toHaveText("HOLDING REGISTERS 1");
  await expect(page.locator(activeRows)).toHaveCount(5);
  await deleteOnlyTable(page);
  await expect(header).toHaveCount(0);
  await expect(page.locator(".mamep-header__tabs")).toHaveText("Register tables");
  await expect(newTrace).toBeDisabled();
  await expect(newTrace).toHaveAttribute("title", "No register tables available");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(items).toHaveText(["HOLDING REGISTERS 1"]);
  await expect(newTrace).toBeEnabled();
  await deleteOnlyTable(page);
  await waitForAutosave(page);
  await openWorkspace(page);
  await expect(page.locator(".register-table-empty")).toBeVisible();
  await expect(items).toHaveCount(0);
  await expect(newTrace).toBeDisabled();
  await page.getByRole("button", { name: "New Holding Register Table" }).click();
  await expect(header).toHaveText("HOLDING REGISTERS 2");
  await expect(page.locator(activeRows)).toHaveCount(5);
  await newTrace.click();
  await page.getByRole("button", { name: /HOLDING REGISTERS 2.*Current table/ }).click();
  await expect(page.getByRole("dialog", { name: "Trace 1", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Trace 1 · HOLDING REGISTERS 2 · Open" })).toBeVisible();
});

test("empty groups create five rows and the header follows selection in both views", async ({ page }) => {
  await openWorkspace(page);
  const header = page.locator(".mamep-header [role=tab][aria-selected=true] .sheet-tab__label");
  await page.getByRole("button", { name: "COILS (R/W)", exact: true }).click();
  await expect(header).toHaveText("COILS 1");
  await expect(page.locator(activeRows)).toHaveCount(5);
  await page.getByRole("button", { name: "Table list options" }).click();
  await page.getByRole("menuitem", { name: "Show Flat List" }).click();
  await expect(page.locator(".sheet-sidebar__group-head")).toHaveCount(0);
  await page.getByRole("tab", { name: "HOLDING REGISTERS 1" }).click();
  await expect(header).toHaveText("HOLDING REGISTERS 1");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(header.locator(".sheet-tab__suffix")).toBeVisible();
  await expect(page.locator(".mamep-header").getByRole("tab")).toHaveCount(1);
  await expect(header).toHaveAttribute("title", "Workspace › Register tables › HOLDING REGISTERS 1");
});
