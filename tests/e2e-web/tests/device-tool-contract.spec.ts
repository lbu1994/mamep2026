import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect } from "./helpers/test";
import { closeSettings, openPluginsSection } from "./helpers/manual-plugins";

test("device-only installation keeps its exchange across an unrelated install, cancels, exports bytes and uninstalls", async ({
  page,
}) => {
  await page.goto(
    "http://localhost:" +
      (process.env.MAMEP_E2E_PORT ?? "5173") +
      "/?mockTransport=1",
  );
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  const section = await openPluginsSection(page);
  const tool = {
    version: 1,
    mode: "device",
    id: "inspect",
    title: { "en-US": "Neutral device" },
    device: {
      resourceField: "resource",
      addressField: "address",
      fileResources: ["data"],
    },
    fields: [
      {
        id: "resource",
        type: "select",
        title: { "en-US": "Source" },
        initial: "data",
        options: [{ value: "data", title: { "en-US": "Data" } }],
      },
      {
        id: "address",
        type: "text",
        title: { "en-US": "Unit" },
        initial: "1",
        persist: false,
      },
    ],
    input: {
      title: { "en-US": "Input" },
      formatField: "resource",
      fileValue: "unused",
    },
    outputs: [],
  };
  const manifest = {
    id: "neutral-inspector",
    name: "Neutral inspector",
    description: "Device tool contract",
    version: "1.0.0",
    apiVersion: "0.0",
    platform: { web: true, node: false },
    permissions: [
      "ui-contribution",
      "communication",
      "device-write",
      "file-write",
    ],
    contributes: { tools: [tool] },
  };
  const entrySource = `export const manifest = ${JSON.stringify(manifest)};
    let received = false;
    let starts = 0, steps = 0, cancelled = false;
    const exchange = {pdu:[3,0,1,0,1],response:[{size:4}]};
    export function activate() {}
    export function handleToolRequest(req) {
      if (req.event === "change" && req.sessionId !== "configuration" && starts === 0) {
        return {confirmation:{title:{"en-US":"Read test data?"},message:{"en-US":"Read the selected test resource."}}};
      }
      if (req.event === "start") { starts++; return {exchange}; }
      if (req.event === "cancel") { cancelled = true; return {}; }
      if (req.event === "receive") { received = req.response[0] === 3; return starts === 2 && ++steps < 800 ? {exchange} : {complete:true}; }
      if (req.event === "export") return { artifact:{name:"received.bin",mimeType:"application/octet-stream",size:3,data:cancelled ? "AQID" : "AP+A"} };
      if (req.event === "query" && received) return {result:{columns:[{id:"value",title:{"en-US":"Value"}}],
        rows:[{id:"0",value:cancelled ? "Cancelled" : "Received response"}],total:1,
        hex:"00 FF 80",files:[{id:"sample",name:"sample.txt",size:3}],
        ...(req.selection === "sample" ? {text:"File preview"} : {})}};
      return {};
    }`;
  await section.getByRole("button", { name: "Install Plugin" }).click();
  await page.getByTestId("plugin-manifest-file-input").setInputFiles({
    name: "unrelated-directory-name.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest,
        entrySource,
        integrity: {
          algorithm: "SHA-256",
          encoding: "utf-8",
          digest: createHash("sha256").update(entrySource).digest("hex"),
        },
      }),
    ),
  });
  const dialog = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await dialog.getByRole("button", { name: "Install", exact: true }).click();
  await expect(section).toContainText("Neutral inspector");
  await closeSettings(page);
  const open = page.getByRole("menuitem", { name: "Neutral device" });
  await open.click();
  await open.click();
  await expect(page.getByRole("tab", { name: "Neutral device" })).toHaveCount(
    1,
  );
  const readSelected = page.getByRole("button", { name: "Read selected" });
  await readSelected.focus();
  await page.keyboard.press("Enter");
  const confirmation = page.getByRole("dialog").filter({ hasText: "Read test data?" });
  await expect(confirmation.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(readSelected).toBeFocused();
  await page.keyboard.press("Enter");
  await confirmation.getByRole("button", { name: "OK" }).click();
  await expect(
    page.getByText("Received response", { exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "HEX", exact: true }).click();
  await expect(page.locator(".device-tool__code")).toHaveText("00 FF 80");
  await page.getByRole("tab", { name: "Files", exact: true }).click();
  await page.getByRole("button", { name: "sample.txt" }).click();
  await expect(page.locator(".device-tool__files pre")).toHaveText("File preview");
  await page.getByRole("tab", { name: "Decoded data" }).click();
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export BIN" }).click();
  const download = await downloadEvent;
  const file = await download.path();
  expect(file && [...(await readFile(file))]).toEqual([0, 255, 128]);
  type DeviceMock = {
    setResponseDelayMs(ms: number): void;
    getTraffic(): { direction: "request" | "response"; timestamp: number }[];
  };
  await page.evaluate(() =>
    (
      window as unknown as { __mamepMock: DeviceMock }
    ).__mamepMock.setResponseDelayMs(10),
  );
  await page.getByRole("button", { name: "Read selected" }).click();
  const otherManager = await openPluginsSection(page);
  await otherManager.getByRole("button", { name: "Install Plugin" }).click();
  await page.getByTestId("plugin-manifest-file-input").setInputFiles({
    name: "independent.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest: {
          id: "independent",
          name: "Independent fixture",
          version: "1.0.0",
          apiVersion: "0.0",
          description: "Separate installation",
          platform: { web: true, node: false },
          permissions: [],
          contributes: {},
        },
      }),
    ),
  });
  await page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" })
    .getByRole("button", { name: "Install", exact: true })
    .click();
  await expect(otherManager).toContainText("Independent fixture");
  await closeSettings(page);
  const installedAt = await page.evaluate(() => performance.now());
  // The mock retains only its most recent 256 events.
  await expect.poll(() => page.evaluate((after) => {
    const events = (window as unknown as { __mamepMock: DeviceMock }).__mamepMock.getTraffic();
    const request = events.findIndex(event => event.timestamp > after && event.direction === "request");
    return request >= 0 && events.slice(request + 1).some(event => event.direction === "response");
  }, installedAt)).toBe(true);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Read selected" }),
  ).toBeEnabled();
  const afterCancel = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export BIN" }).click();
  const cancelledFile = await (await afterCancel).path();
  expect(cancelledFile && [...(await readFile(cancelledFile))]).toEqual([
    1, 2, 3,
  ]);
  const manager = await openPluginsSection(page);
  await manager
    .locator(".ant-listy-item")
    .filter({ hasText: "Neutral inspector" })
    .getByRole("button", { name: "Uninstall" })
    .click();
  await page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" })
    .getByRole("button", { name: "Uninstall", exact: true })
    .click();
  await closeSettings(page);
  await expect(open).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Neutral device" })).toHaveCount(
    0,
  );
});
