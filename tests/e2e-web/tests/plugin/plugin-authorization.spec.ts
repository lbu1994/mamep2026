import { expect, test, type Page, type Worker } from "@playwright/test";

import { waitForModalSettled } from "@mamep2026/e2e-fixtures/modal";
import { waitForPluginInstallDialog } from "../helpers/manual-plugins";
import { executableFixture, probeManifest, probeSource } from "@mamep2026/e2e-fixtures/storage-probe";
import {
  applicationStorageContent,
  copyWorkspaceToBackup,
  readApplicationStorage,
  tamperStoredPlugin,
} from "@mamep2026/e2e-fixtures/storage-helpers";

for (const mode of ["isolated", "same-process"] as const) {
  test(`JSON package integrity, consent and restart: ${mode}`, async ({
    page,
    baseURL,
  }) => {
    await openPlugins(page, baseURL);
    const manifest = {
      id: "json-package",
      name: "JSON package",
      description: "Integrity regression",
      version: "1.0.0",
      apiVersion: "0.0",
      platform: { web: true, node: false },
      permissions: [],
      executionRequirements: { version: 0, requiredExecution: mode },
    };
    const entrySource = `export const manifest = ${JSON.stringify(manifest)};\r\nexport function activate() { ${mode === "same-process" ? 'document.documentElement.dataset.jsonPlugin = "active";' : ""} }\r\n`;
    const pack = executableFixture(manifest, entrySource);
    const { resources, integrity } = pack;
    const upload = async (data: unknown) =>
      page.getByTestId("plugin-manifest-file-input").setInputFiles({
        name: "plugin.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(data)),
      });
    await upload({
      ...pack,
      resources: executableFixture(manifest, entrySource + " ").resources,
    });
    // 完整性错误由 modal.error 呈现（antd v6 同时渲染弹窗标题与确认标题，定位确认标题）。
    const integrityError = page.locator(
      ".ant-modal-confirm-error .ant-modal-confirm-title",
    );
    await expect(integrityError).toHaveText(
      "The plugin package or source integrity check is invalid. Rebuild or obtain the original package.",
    );
    await page
      .locator(".ant-modal-confirm-error .ant-modal-confirm-btns .ant-btn-primary")
      .click();
    await expect(page.locator(".ant-modal-confirm-error")).toHaveCount(0);
    await expect(page.locator(".ant-modal-container").filter({ hasText: "Install this plugin?" })).toHaveCount(0);
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
    await upload(pack);
    const dialog = await waitForPluginInstallDialog(page);
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("data-json-plugin");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    await upload(pack);
    await waitForPluginInstallDialog(page);
    await dialog
      .getByRole("button", {
        name:
          mode === "isolated"
            ? "Install"
            : "Authorize same-process execution and install",
        exact: true,
      })
      .click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => (await readApplicationStorage(page)).plugins)
      .toMatchObject({
        schemaVersion: 0,
        plugins: [
          { resources, integrity, enabled: true, approval: { version: 0 } },
        ],
      });
    await openPlugins(page, baseURL);
    const row = page
      .getByTestId("plugin-manager")
      .locator(".ant-listy-item")
      .filter({ hasText: "JSON package" });
    await expect(row.getByRole("switch")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    if (mode === "same-process")
      await expect(page.locator("html")).toHaveAttribute(
        "data-json-plugin",
        "active",
      );
    else
      await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(
        1,
      );
    await tamperStoredPlugin(page, "source", manifest.id);
    await openPlugins(page, baseURL);
    await expect(row.getByRole("switch")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await expect(page.locator("html")).not.toHaveAttribute("data-json-plugin");
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
    // Reviewing a damaged record must preserve its digest and must not execute it.
    await row.getByRole("button", { name: "Review permissions" }).click();
    await expect(
      page.locator(".ant-modal-confirm-error .ant-modal-confirm-title"),
    ).toHaveText(
      "The plugin package or source integrity check is invalid. Rebuild or obtain the original package.",
    );
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
  });
}

/**
 * 在虚拟时钟中推进直到条件成立。每轮前进 500ms 虚拟时间并短暂让出事件循环，
 * 使宿主的截止、心跳与停止定时器按契约值触发；超时仍由 expect.poll 报告失败。
 */
async function advanceClockUntil(
  page: Page,
  condition: () => boolean | Promise<boolean>,
): Promise<void> {
  await expect
    .poll(
      async () => {
        await page.clock.runFor(500);
        return condition();
      },
      { timeout: 30_000, intervals: [50, 100, 200] },
    )
    .toBe(true);
}

async function openPlugins(page: Page, baseURL?: string) {
  const origin = baseURL ?? `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}`;
  await page.goto(`${origin}/?mockTransport=1`);
  // Workspace hydration includes a worker import; wait for readiness before testing plugins.
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({
    timeout: 30000,
  });
  if (baseURL !== undefined) {
    const connection = page
      .locator(".ant-modal-container")
      .filter({ hasText: "Connection Settings" });
    await expect(connection).toBeVisible();
    // 同样等入场动画结束，避免 Cancel 点击落在缩放位移中的坐标上。
    await waitForModalSettled(
      page.locator(".ant-modal:visible").filter({ hasText: "Connection Settings" }),
    );
    await connection
      .getByRole("button", { name: /Cancel|Close/i })
      .first()
      .click();
    await expect(connection).toBeHidden();
  }
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  // 入场 zoom 动画期间点击页签会丢失（页签只获焦点、不切换），等动画结束再点。
  const settingsModal = page.locator(".settings-modal:visible");
  await waitForModalSettled(settingsModal);
  await settingsModal.getByRole("tab", { name: "Plugins" }).click();
  await expect(page.getByTestId("plugin-manager")).toBeVisible();
}

async function previewJson(page: Page, manifest: { name: string }, entrySource: string) {
  const text = JSON.stringify(executableFixture(manifest, entrySource));
  await page.getByTestId("plugin-manifest-file-input").setInputFiles({
    name: "fixture.json", mimeType: "application/json", buffer: Buffer.from(text),
  });
  const dialog = await waitForPluginInstallDialog(page);
  await expect(dialog).toContainText(manifest.name);
  return dialog;
}

const lifecycleManifest = {
  id: "sandbox-consent", name: "Sandbox verified", version: "1.0.0", apiVersion: "0.0",
  description: "Lifecycle fixture", platform: { web: true, node: false }, permissions: [], contributes: {},
};
const lifecycleSource = `export const manifest = ${JSON.stringify(lifecycleManifest)}; export function activate() {}`;

for (const failure of [
  "stop-hang",
  "stop-throw",
  "activation-hang",
  "heartbeat-hang",
  "message-flood",
] as const) {
  test(`SEC-05 releases a real isolated Worker: ${failure}`, async ({
    page,
    baseURL,
  }) => {
    // 宿主截止（加载 10s、激活 10s、心跳 5s+10s、停止 1s）由页面虚拟时钟驱动，
    // 下方通过 advanceClockUntil 推进时间，不改变契约值，也不等待真实时间。
    await page.clock.install();
    await openPlugins(page, baseURL);
    const liveWorkers = new Set<Worker>();
    page.on("worker", (worker) => {
      // Reload also creates the application's workspace parser Worker, which stays alive.
      if (!worker.url().startsWith("blob:")) return;
      liveWorkers.add(worker);
      worker.on("close", () => liveWorkers.delete(worker));
    });
    const manifest = { ...lifecycleManifest, id: "sec05", name: "Lifecycle budgets" };
    // Inject timing and delivery faults from the driver. The plugin itself only exercises lifecycle hooks.
    if (failure === "heartbeat-hang" || failure === "message-flood") {
      await page.evaluate((fault) => {
        const original = MessagePort.prototype.postMessage;
        MessagePort.prototype.postMessage = function (packet, options?: Transferable[] | StructuredSerializeOptions) {
          if (packet?.kind === "message" && packet.data?.type === "ping") {
            if (fault === "heartbeat-hang") return;
            for (let i = 0; i < 140; i++) {
              this.dispatchEvent(new MessageEvent("message", {
                data: { kind: "message", data: { version: 0, type: "pong", id: packet.data.id } },
              }));
            }
            return;
          }
          return Reflect.apply(original, this, [packet, options]);
        };
      }, failure);
    }
    const source = `export const manifest = ${JSON.stringify(manifest)};
      export function activate() {
        ${failure === "activation-hang" ? "return new Promise(() => {});" : ""}
      }
      export function deactivate() {
        ${failure === "stop-hang" ? "return new Promise(() => {});" : ""}
        ${failure === "stop-throw" ? "throw new Error('SEC-05 stop rejected');" : ""}
      }`;
    const dialog = await previewJson(page, manifest, source);
    await expect.poll(() => liveWorkers.size).toBe(0);
    await dialog
      .getByRole("button", {
        name: "Install",
        exact: true,
      })
      .click();
    // Loading has a 10-second contract; advance virtual time past that deadline.
    await advanceClockUntil(page, () => dialog.isHidden());
    const row = page
      .getByTestId("plugin-manager")
      .locator(".ant-listy-item")
      .filter({ hasText: "Lifecycle budgets" });
    const toggle = row.getByRole("switch");
    if (failure.startsWith("stop-")) {
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await toggle.click();
    }
    await advanceClockUntil(
      page,
      async () => (await toggle.getAttribute("aria-checked")) === "false",
    );
    await advanceClockUntil(page, async () => liveWorkers.size === 0);
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
    await expect
      .poll(async () => (await readApplicationStorage(page)).plugins)
      .toMatchObject({ plugins: [{ enabled: false }] });
    // A normal reload must preserve the disabled failure state and must not replay activation.
    await openPlugins(page, baseURL);
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
    expect(liveWorkers.size).toBe(0);
  });
}

for (const mode of ["same-process", "isolated"] as const) {
  test(`disabled ${mode} restore never executes entry and explicit enable loads once`, async ({
    page,
    baseURL,
  }) => {
    const calls: string[] = [];
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.text().startsWith("SEC-04:")) calls.push(message.text());
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    const manifest = { id: "disabled-restore", name: "Disabled restore", version: "1.0.0",
      apiVersion: "0.0", description: "Disabled restore regression", executionRequirements: { version: 0, requiredExecution: mode },
      platform: { web: true, node: false }, permissions: [], contributes: {} };
    const source = `
console.log("SEC-04:entry");
export const manifest = ${JSON.stringify(manifest)};
export function activate() { console.log("SEC-04:activate"); }
export function deactivate() { console.log("SEC-04:deactivate"); }
`;
    await openPlugins(page, baseURL);
    const dialog = await previewJson(page, manifest, source);
    if (mode === "same-process") {
      const authorize = dialog.getByRole("button", {
        name: "Authorize same-process execution and install", exact: true,
      });
      await expect(authorize).toBeVisible();
      const actions = dialog.locator(".ant-modal-confirm-btns");
      await expect.poll(() => actions.evaluate(footer => {
        const bounds = footer.getBoundingClientRect();
        const [cancel, confirm] = Array.from(footer.querySelectorAll("button"), button =>
          button.getBoundingClientRect());
        return cancel && confirm && confirm.top >= cancel.bottom &&
          [cancel, confirm].every(box => Math.abs(box.x - bounds.x) <= 1 &&
            Math.abs(box.width - bounds.width) <= 1);
      })).toBe(true);
    }
    await dialog
      .getByRole("button", {
        name:
          mode === "same-process"
            ? "Authorize same-process execution and install"
            : "Install",
        exact: true,
      })
      .click();
    await expect(dialog).toBeHidden();
    const row = page
      .getByTestId("plugin-manager")
      .locator(".ant-listy-item")
      .filter({ hasText: "Disabled restore" });
    const toggle = row.getByRole("switch");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect
      .poll(() => calls.filter((call) => call === "SEC-04:activate").length)
      .toBe(1);

    const savedPlugins = async () =>
      (await readApplicationStorage(page)).plugins;
    await expect
      .poll(savedPlugins)
      .toMatchObject({ plugins: [{ enabled: true }] });
    // An enabled restart is the control: the same source must execute normally.
    calls.length = 0;
    await openPlugins(page, baseURL);
    await expect.poll(() => calls).toEqual(["SEC-04:entry", "SEC-04:activate"]);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(savedPlugins)
      .toMatchObject({ plugins: [{ enabled: false }] });
    await expect.poll(() => calls.at(-1)).toBe("SEC-04:deactivate");
    const disabledRecord = await savedPlugins();
    expect(disabledRecord).toMatchObject({
      plugins: [
        {
          resources: [expect.objectContaining({ content: source })],
          executionMode: mode,
          enabled: false,
        },
      ],
    });

    calls.length = 0;
    await openPlugins(page, baseURL);
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
    expect(calls).toEqual([]);
    expect(await savedPlugins()).toEqual(disabledRecord);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => calls).toEqual(["SEC-04:entry", "SEC-04:activate"]);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(() => calls)
      .toEqual(["SEC-04:entry", "SEC-04:activate", "SEC-04:deactivate"]);
    await expect
      .poll(savedPlugins)
      .toMatchObject({ plugins: [{ enabled: false }] });
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);

    calls.length = 0;
    await openPlugins(page, baseURL);
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
    expect(calls).toEqual([]);
    expect(await savedPlugins()).toEqual(disabledRecord);
    expect(errors).toEqual([]);
  });
}

test("preview and cancellation create no Worker or iframe", async ({
  page,
  baseURL,
}) => {
  const errors: string[] = [];
  const liveWorkers = new Set<Worker>();
  let workerCount = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await openPlugins(page, baseURL);
  // Track plugin workers only; workspace parsing owns a separate long-lived worker.
  page.on("worker", (worker) => {
    workerCount++;
    liveWorkers.add(worker);
    worker.on("close", () => liveWorkers.delete(worker));
  });
  const baseline = await page.locator('iframe[title="Plugin runtime"]').count();
  for (let attempt = 0; attempt < 2; attempt++) {
    const dialog = await previewJson(page, lifecycleManifest, lifecycleSource);
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(
      baseline,
    );
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(
      baseline,
    );
    await expect.poll(() => liveWorkers.size).toBe(0);
  }
  expect(workerCount).toBe(0);
  expect(errors).toEqual([]);
});

test("rejects a standalone module without evaluating its top-level code", async ({ page, baseURL }) => {
  await openPlugins(page, baseURL);
  await page.getByTestId("plugin-manifest-file-input").setInputFiles({
    name: "unsupported.mjs", mimeType: "text/javascript",
    buffer: Buffer.from("document.documentElement.dataset.legacyPreview = 'executed';"),
  });
  await expect(page.getByRole("alert").getByText(/plugin package or source integrity/i)).toBeVisible();
  await expect(page.locator(".ant-modal-container").filter({ hasText: "Install this plugin?" })).toHaveCount(0);
  await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-legacy-preview");
});

test("isolated read-only probe cannot open a database or see the host bridge on install and restart", async ({
  page,
  baseURL,
}) => {
  let passed = 0;
  page.on("console", (message) => {
    if (message.text() === "Read-only storage probe passed") passed++;
  });
  await openPlugins(page, baseURL);
  await expect
    .poll(async () => (await readApplicationStorage(page)).workspace)
    .not.toBeNull();
  await copyWorkspaceToBackup(page);
  const before = await readApplicationStorage(page);
  const dialog = await previewJson(page, probeManifest, probeSource);
  expect(await readApplicationStorage(page)).toEqual(before);
  await dialog
    .getByRole("button", {
      name: "Install",
      exact: true,
    })
    .click();
  await expect(dialog).toBeHidden();
  const row = page
    .getByTestId("plugin-manager")
    .locator(".ant-listy-item")
    .filter({ hasText: "Storage isolation regression" });
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await expect
    .poll(async () => (await readApplicationStorage(page)).plugins)
    .not.toBeNull();
  await expect.poll(() => passed).toBe(1);
  const installed = await readApplicationStorage(page);
  expect(installed.workspace).toEqual(before.workspace);
  expect(installed["workspace-backup"]).toEqual(before["workspace-backup"]);
  await openPlugins(page, baseURL);
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(1);
  await expect.poll(() => passed).toBe(2);
  expect(applicationStorageContent(await readApplicationStorage(page))).toEqual(
    applicationStorageContent(installed),
  );
});

for (const change of ["source", "mode", "approval"] as const) {
  test(`restart rejects ${change} tampering before same-process import`, async ({
    page,
    baseURL,
  }) => {
    await openPlugins(page, baseURL);
    const manifest = { ...lifecycleManifest, executionRequirements: {
      version: 0, requiredExecution: change === "mode" ? "isolated" : "same-process",
    } };
    const source = `export const manifest = ${JSON.stringify(manifest)};
      export function activate() { if (typeof document !== "undefined") document.documentElement.dataset.approvedPlugin = "executed"; }`;
    const dialog = await previewJson(page, manifest, source);
    if (change !== "mode")
      await expect(
        dialog.getByRole("button", {
          name: "Authorize same-process execution and install",
          exact: true,
        }),
      ).toBeVisible();
    await dialog
      .getByRole("button", {
        name:
          change === "mode"
            ? "Install"
            : "Authorize same-process execution and install",
        exact: true,
      })
      .click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => (await readApplicationStorage(page)).plugins)
      .not.toBeNull();
    if (change !== "mode") {
      await expect(page.locator("html")).toHaveAttribute(
        "data-approved-plugin",
        "executed",
      );
      // Prove intact consent restores before testing the changed record.
      await openPlugins(page, baseURL);
      await expect(page.locator("html")).toHaveAttribute(
        "data-approved-plugin",
        "executed",
      );
    }
    await tamperStoredPlugin(page, change);
    await openPlugins(page, baseURL);
    const row = page
      .getByTestId("plugin-manager")
      .locator(".ant-listy-item")
      .filter({ hasText: "Sandbox verified" });
    await expect(row.getByRole("switch")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await expect(
      row.getByRole("button", { name: "Review permissions" }),
    ).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-approved-plugin",
      "executed",
    );
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-unapproved-plugin",
      "executed",
    );
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
  });
}

test("approved isolated plugin restores, disables and re-enables through a fresh runtime", async ({
  page,
  baseURL,
}) => {
  await openPlugins(page, baseURL);
  const dialog = await previewJson(page, lifecycleManifest, lifecycleSource);
  await dialog
    .getByRole("button", {
      name: "Install",
      exact: true,
    })
    .click();
  await expect(dialog).toBeHidden();
  const row = page
    .getByTestId("plugin-manager")
    .locator(".ant-listy-item")
    .filter({ hasText: "Sandbox verified" });
  await expect(row).toBeVisible();
  await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(1);
  await row.getByRole("switch").click();
  await expect(row.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
  await row.getByRole("switch").click();
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(1);
  await expect
    .poll(async () => (await readApplicationStorage(page)).plugins)
    .toMatchObject({
      plugins: [{ manifest: { id: lifecycleManifest.id }, enabled: true, approval: { version: 0 } }],
    });
  await openPlugins(page, baseURL);
  await expect(row).toBeVisible();
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(1);
  await expect(page.getByTestId("plugin-manager")).not.toContainText(
    "Unapproved communication was allowed",
  );
});
