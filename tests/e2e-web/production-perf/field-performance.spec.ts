import type { Page } from "@playwright/test";
import { expect, test } from "../tests/fixtures";

const BASE_URL = "http://localhost:4173/";
const PERFORMANCE_URL = `${BASE_URL}?fieldPerformance=1`;
const STORAGE_KEY = "mamep:field-performance";

async function closeStartupConnectionModal(page: Page): Promise<void> {
  const modal = page
    .locator(".ant-modal-wrap")
    .filter({ hasText: "Connection Settings" })
    .last();
  await modal
    .waitFor({ state: "visible", timeout: 5_000 })
    .catch(() => undefined);
  if (!(await modal.isVisible())) return;
  const cancel = modal.getByRole("button", { name: /Cancel|Close/i }).first();
  if (await cancel.isVisible()) {
    await cancel.click();
    await expect(modal).toBeHidden();
  }
}

async function openSettings(page: Page) {
  await page
    .locator(".mamep-header")
    .getByRole("button", { name: /^Settings$/ })
    .click();
  const drawer = page.locator(".settings-modal:visible");
  await expect(drawer).toBeVisible();
  return drawer;
}

test("ordinary settings hide sampling controls without loading the sampler", async ({
  page,
}) => {
  const samplerRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/field-performance-[^/]+\.js(?:\?|$)/.test(request.url())) {
      samplerRequests.push(request.url());
    }
  });
  await page.goto(BASE_URL);
  await expect(page.locator(".mamep-header")).toBeVisible({ timeout: 15_000 });
  await closeStartupConnectionModal(page);
  const drawer = await openSettings(page);
  await expect(drawer.getByRole("tab", { name: "Appearance" })).toBeVisible();
  await expect(drawer.getByTestId("local-performance-settings")).toHaveCount(0);
  await drawer.locator(".ant-modal-close").first().click();
  await openSettings(page);
  expect(samplerRequests).toEqual([]);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY),
  ).toBeNull();
});

test("explicit production controls support sampling, hidden-state recovery, export and cleanup", async ({
  page,
}) => {
  await page.goto(PERFORMANCE_URL);
  await expect(page.locator(".mamep-header")).toBeVisible({ timeout: 15_000 });
  await closeStartupConnectionModal(page);

  const firstDrawer = await openSettings(page);
  await firstDrawer.getByRole("tab", { name: "Performance", exact: true }).click();
  const section = firstDrawer.getByTestId("local-performance-settings");
  await expect(section).toBeVisible();
  const enabledSwitch = section.getByRole("switch", {
    name: "Collect performance data",
  });
  await expect(enabledSwitch).not.toBeChecked();
  await expect(section.getByText(/never uploads/i)).toBeVisible();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY),
  ).toBeNull();

  await enabledSwitch.click();
  await expect(enabledSwitch).toBeChecked();
  await section.getByText("Warm", { exact: true }).click();
  await expect(section.locator(".ant-segmented-item-selected")).toContainText(
    "Warm",
  );
  await firstDrawer.locator(".ant-modal-close").first().click();

  await page.reload();
  await expect(page.locator(".mamep-header")).toBeVisible({ timeout: 15_000 });
  await closeStartupConnectionModal(page);

  const secondDrawer = await openSettings(page);
  await secondDrawer.getByRole("tab", { name: "Performance", exact: true }).click();
  const secondSection = secondDrawer.getByTestId("local-performance-settings");
  await expect(
    secondSection.getByRole("switch", { name: "Collect performance data" }),
  ).toBeChecked();
  await expect(secondSection.getByText("Warm", { exact: true })).toBeVisible();
  await secondDrawer.locator(".ant-modal-close").first().click();

  await expect
    .poll(
      () =>
        page.evaluate((key) => {
          const raw = localStorage.getItem(key);
          if (raw === null) return 0;
          const parsed = JSON.parse(raw) as { sessions?: unknown[] };
          return parsed.sessions?.length ?? 0;
        }, STORAGE_KEY),
      { timeout: 10_000 },
    )
    .toBeGreaterThan(0);

  const stored = await page.evaluate(
    (key) => localStorage.getItem(key),
    STORAGE_KEY,
  );
  expect(stored).not.toBeNull();
  expect(stored).not.toContain("cellText");
  expect(stored).not.toContain("registerValues");
  expect(stored).not.toContain("bytesHex");
  const parsedStored = JSON.parse(stored ?? "{}") as {
    enabled?: boolean;
    cacheMode?: string;
    networkProfile?: string;
    sessions?: Array<{
      cacheMode?: string;
      networkProfile?: string;
      metrics?: { interactionCount?: number; inpMs?: number | null };
    }>;
  };
  expect(parsedStored.enabled).toBe(true);
  expect(parsedStored.cacheMode).toBe("warm");
  expect(parsedStored.networkProfile).toBe("local");
  expect(parsedStored.sessions?.[0]?.cacheMode).toBe("warm");
  expect(parsedStored.sessions?.[0]?.networkProfile).toBe("local");
  expect(
    parsedStored.sessions?.[0]?.metrics?.interactionCount ?? 0,
  ).toBeGreaterThan(0);

  // Saved sampling continues independently of whether Settings exposes its controls.
  const previousSessionCount = parsedStored.sessions?.length ?? 0;
  await page.goto(BASE_URL);
  await expect(page.locator(".mamep-header")).toBeVisible({ timeout: 15_000 });
  await closeStartupConnectionModal(page);
  const hiddenDrawer = await openSettings(page);
  await expect(
    hiddenDrawer.getByTestId("local-performance-settings"),
  ).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const state = JSON.parse(localStorage.getItem(key) ?? "{}");
        return state.sessions?.length ?? 0;
      }, STORAGE_KEY),
    )
    .toBeGreaterThan(previousSessionCount);

  await page.goto(PERFORMANCE_URL);
  await expect(page.locator(".mamep-header")).toBeVisible({ timeout: 15_000 });
  await closeStartupConnectionModal(page);
  const drawer = await openSettings(page);
  await drawer.getByRole("tab", { name: "Performance", exact: true }).click();
  const exportButton = drawer.getByRole("button", {
    name: "Export local report",
  });
  await expect(exportButton).toBeEnabled();
  const downloadPromise = page.waitForEvent("download");
  await exportButton.click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  if (stream === null)
    throw new Error("field performance report stream missing");
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const report = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
    schemaVersion?: number;
    kind?: string;
    privacy?: {
      anonymous?: boolean;
      uploaded?: boolean;
      containsWorkspaceContent?: boolean;
      containsDeviceMessages?: boolean;
    };
    sessions?: unknown[];
  };
  expect(report.schemaVersion).toBe(0);
  expect(report.kind).toBe("mamep-local-web-performance");
  expect(report.privacy).toEqual({
    anonymous: true,
    uploaded: false,
    containsWorkspaceContent: false,
    containsDeviceMessages: false,
  });
  expect(report.sessions?.length ?? 0).toBeGreaterThan(0);

  // Stop before clearing so a new sample cannot repopulate the local report.
  const samplingSwitch = drawer.getByRole("switch", {
    name: "Collect performance data",
  });
  await samplingSwitch.click();
  await expect(samplingSwitch).not.toBeChecked();
  await drawer.getByRole("button", { name: "Clear local data" }).click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(exportButton).toBeDisabled();
  const cleared = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? "{}"),
    STORAGE_KEY,
  );
  expect(cleared.enabled).toBe(false);
  expect(cleared.sessions).toEqual([]);
  await page.reload();
  await expect(page.locator(".mamep-header")).toBeVisible({ timeout: 15_000 });
  await closeStartupConnectionModal(page);
  const clearedDrawer = await openSettings(page);
  await clearedDrawer.getByRole("tab", { name: "Performance", exact: true }).click();
  await expect(
    clearedDrawer.getByRole("switch", { name: "Collect performance data" }),
  ).not.toBeChecked();
  await expect(
    clearedDrawer.getByRole("button", { name: "Export local report" }),
  ).toBeDisabled();
});
