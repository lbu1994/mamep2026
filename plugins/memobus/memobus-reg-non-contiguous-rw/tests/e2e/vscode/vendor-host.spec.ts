import {
  approve,
  expectApproval,
  loadStore,
  pluginRow,
  saveStore,
  storageTest,
  unapproved,
  type StorageBridge,
} from "@mamep2026/e2e-vscode/storage-harness";
import { expect, type Frame } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const PLUGIN_ID = "memobus-reg-non-contiguous-rw";
const PLUGIN_NAME = "Memobus Register Non-contiguous R/W";
const TABLE_NAME = "Memobus registers · Non-Contiguous R/W";
const artifact = path.resolve(
  import.meta.dirname,
  "../../../release",
  `${PLUGIN_ID}.json`,
);

/** 确保侧栏按表类型分组（幂等）。 */
async function groupTablesByType(scope: Frame) {
  await scope.getByRole("button", { name: "Table list options" }).click();
  const group = scope.getByRole("menuitem", {
    name: "Group by Table Type",
    exact: true,
  });
  const flat = scope.getByRole("menuitem", {
    name: "Show Flat List",
    exact: true,
  });
  await expect(group.or(flat)).toBeVisible();
  if (await group.isVisible()) {
    await group.click();
    await expect(group).toHaveCount(0);
    return;
  }
  await scope.getByRole("button", { name: "Table list options" }).click();
  await expect(flat).toHaveCount(0);
}

storageTest(
  "vendor host failure, retry and lifecycle reach the production Webview",
  async ({ run }, info) => {
    const marker = path.join(run.directory, "vendor-ready");
    const record = unapproved(PLUGIN_ID, PLUGIN_NAME, "");
    const distribution = JSON.parse(await readFile(artifact, "utf8"));
    record.manifest = distribution.manifest;
    record.executionMode = "same-process";
    record.entrySource = distribution.entrySource;
    // Only the Extension Host fails. Preview and Webview activation still execute the vendor entry.
    record.entrySource += `\nif (globalThis.process?.versions?.node) {
    const fs = await import("node:fs");
    if (!fs.existsSync(${JSON.stringify(marker)})) throw new Error("Vendor dependency unavailable");
  }`;
    record.integrity = {
      algorithm: "SHA-256",
      encoding: "utf-8",
      digest: createHash("sha256")
        .update(record.entrySource, "utf8")
        .digest("hex"),
    };
    let frame = await run.launch();
    await saveStore(frame, { schemaVersion: 0, plugins: [record] });
    await run.close();
    frame = await run.launch();
    await approve(frame, record.manifest.name, "same-process");
    const state = frame.getByTestId(`host-plugin-state-${PLUGIN_ID}`);
    const table = frame.getByRole("button", {
      name: TABLE_NAME,
      exact: true,
    });
    const snapshot = () =>
      frame.evaluate(() =>
        (
          window as unknown as { mamepHost: StorageBridge }
        ).mamepHost.hostPluginState(),
      );
    await expect(state).toContainText("Host: failed");
    await expect(state).toContainText("Vendor dependency unavailable");
    await expect(table).toHaveCount(0);
    const failed = await snapshot();
    expect(failed).toMatchObject({
      ok: true,
      value: {
        plugins: [{ stage: "failed", contributions: { protocolIds: [] } }],
      },
    });
    const saved = await loadStore(frame);
    expectApproval(saved.plugins[0] ?? record);

    // Recover the fixture dependency without changing source or approval, then use the real retry button.
    await writeFile(marker, "ready");
    await pluginRow(frame, record.manifest.name)
      .getByRole("button", { name: "Reload on Host", exact: true })
      .click();
    await expect(state).toContainText("Host: active");
    await expect(state).not.toContainText("Vendor dependency unavailable");
    const recovered = await snapshot();
    expect(recovered).toMatchObject({
      ok: true,
      value: {
        plugins: [
          { stage: "active", contributions: { protocolIds: [`${PLUGIN_ID}:standard`] } },
        ],
      },
    });
    expect(await loadStore(frame)).toEqual(saved);
    await frame.locator(".settings-modal .ant-modal-close").click();
    const mobileTables = frame.getByRole("button", { name: "Open table list" });
    if (await mobileTables.isVisible()) await mobileTables.click();
    await groupTablesByType(frame);
    await expect(table).toBeVisible();
    if (await mobileTables.isVisible()) await table.press("Escape");
    await frame.getByRole("button", { name: "Settings", exact: true }).click();
    await frame
      .locator(".settings-modal")
      .getByRole("tab", { name: "Plugins" })
      .click();
    const toggle = pluginRow(frame, record.manifest.name).getByRole("switch");
    await toggle.click();
    await expect(state).toContainText("Host: disabled");
    await expect(table).toHaveCount(0);
    await toggle.click();
    await expect(state).toContainText("Host: active");
    await run.close();
    expect(run.diskStore()).toEqual(saved);
    frame = await run.launch();
    await expect(
      frame.getByTestId(`host-plugin-state-${PLUGIN_ID}`),
    ).toContainText("Host: active");
    await pluginRow(frame, record.manifest.name)
      .getByRole("button", { name: "Uninstall", exact: true })
      .click();
    const dialog = frame
      .locator(".ant-modal-container")
      .filter({ hasText: "Uninstall this plugin?" });
    await dialog
      .getByRole("button", { name: "Uninstall", exact: true })
      .click();
    await expect(pluginRow(frame, record.manifest.name)).toHaveCount(0);
    await expect
      .poll(snapshot)
      .toMatchObject({ ok: true, value: { plugins: [] } });
    await expect(
      frame.getByRole("button", {
        name: TABLE_NAME,
        exact: true,
      }),
    ).toHaveCount(0);
    await info.attach("vendor-host-states", {
      body: JSON.stringify({ failed, recovered }, null, 2),
      contentType: "application/json",
    });
  },
);
