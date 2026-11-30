import {
  _electron,
  expect,
  test,
  type Frame,
  type Page,
} from "@playwright/test";
import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createPollingPeer,
  startTcpPolling,
} from "@mamep2026/e2e-fixtures/polling-lifecycle";

const ROOT = path.resolve(import.meta.dirname, "../../..");

interface TableUpdateProbe {
  values: Array<{ text: string; at: number }>;
  observer: MutationObserver;
}
interface Bridge {
  sessionConnect(payload: unknown): Promise<{ ok: boolean }>;
  sessionGetState(): Promise<{
    ok: boolean;
    value?: { connectionState: string };
  }>;
}

async function command(page: Page, text: string): Promise<void> {
  console.log(`[lifecycle] command: ${text}`);
  await expect(
    page.getByRole("menuitem", { name: "View", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press("F1");
  const input = page.locator(".quick-input-widget input");
  const action = page
    .locator(".quick-input-list .monaco-list-row")
    .filter({ hasText: text })
    .first();
  // The palette can open before Extension Host registers its commands.
  // Refresh the query while waiting; execute only after the command is available.
  await expect
    .poll(
      async () => {
        await input.fill(">");
        await input.fill(`>${text}`);
        return action.isVisible();
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  await action.click();
}

async function frameFor(page: Page): Promise<Frame> {
  let found: Frame | undefined;
  await expect
    .poll(async () => {
      for (const frame of page.frames()) {
        if (
          frame.url().startsWith("vscode-webview://") &&
          (await frame
            .locator("#root .ant-app")
            .count()
            .catch(() => 0))
        ) {
          found = frame;
          return true;
        }
      }
      return false;
    })
    .toBe(true);
  if (!found) throw new Error("Missing restored Webview");
  await expect
    .poll(() =>
      found?.evaluate(
        () =>
          performance.getEntriesByName("mamep:startup:plugins-settled").length,
      ),
    )
    .toBeGreaterThan(0);
  const modal = found.getByRole("dialog", { name: "Connection Settings" });
  await expect(modal).toBeVisible();
  await modal.locator(".ant-modal-close").click();
  await expect(modal).toBeHidden();
  return found;
}

async function openWorkbench(fakeSerial = true) {
  const directory = await mkdtemp(path.join(tmpdir(), "mamep-lifecycle-"));
  const target = path.resolve(directory);
  if (
    path.dirname(target) !== path.resolve(tmpdir()) ||
    !path.basename(target).startsWith("mamep-lifecycle-")
  )
    throw new Error("Unexpected cleanup path");
  try {
    await mkdir(path.join(directory, "user-data/User"), { recursive: true });
    await writeFile(
      path.join(directory, "user-data/User/settings.json"),
      JSON.stringify({
        "workbench.startupEditor": "none",
        "workbench.colorTheme": "Light Modern",
        "extensions.autoUpdate": false,
        "telemetry.telemetryLevel": "off",
        "chat.disableAIFeatures": true,
      }),
    );
    const executablePath =
      process.env.MAMEP_VSCODE_EXECUTABLE ??
      (await downloadAndUnzipVSCode({
        cachePath: path.join(ROOT, ".vscode-test"),
      }));
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (
        value !== undefined &&
        !/^(VSCODE_|MAMEP_)/i.test(key) &&
        key !== "ELECTRON_RUN_AS_NODE"
      )
        env[key] = value;
    }
    if (fakeSerial) {
      env.MAMEP_FAKE_SERIAL = "1";
      env.MAMEP_FAKE_SERIAL_DELAY_MS = "40";
    }
    const app = await _electron.launch({
      executablePath,
      env,
      args: [
        "--skip-welcome",
        "--skip-release-notes",
        "--disable-updates",
        "--disable-telemetry",
        "--new-window",
        "--locale=en",
        `--extensionDevelopmentPath=${path.join(ROOT, "apps/vscode-extension")}`,
        `--user-data-dir=${path.join(directory, "user-data")}`,
        `--extensions-dir=${path.join(directory, "extensions")}`,
      ],
    });
    return { app, target };
  } catch (error) {
    await rm(target, { recursive: true, force: true });
    throw error;
  }
}

// eslint-disable-next-line no-empty-pattern -- This test owns an isolated VSCode process.
test("serializer reload and close/reopen restore an offline workspace snapshot", async ({}, info) => {
  const { app, target } = await openWorkbench();
  try {
    await app
      .context()
      .tracing.start({ screenshots: true, snapshots: true, sources: true });
    const page = await app.firstWindow();
    console.log("[lifecycle] workbench window opened");
    await page.setViewportSize({ width: 1600, height: 1000 });
    await command(page, "Mamep2026");
    let frame = await frameFor(page);
    console.log("[lifecycle] initial Webview ready");
    const row = () =>
      frame
        .locator(
          ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
        )
        .first();
    const name = row().locator('[data-register-cell="name"]');
    await name.click();
    await name.fill("Lifecycle snapshot");
    await name.press("Enter");
    await expect(name).toHaveAttribute(
      "data-committed-value",
      "Lifecycle snapshot",
    );
    const address = row().locator('[data-register-cell="address"]');
    await address.click();
    await address.fill("1");
    await address.press("Enter");
    await expect(address).toHaveAttribute("data-committed-value", "1");
    expect(
      await frame.evaluate(() =>
        (window as unknown as { mamepHost: Bridge }).mamepHost.sessionConnect({
          portId: "FAKE-1",
          slaveAddress: 1,
          profile: {
            id: "lifecycle",
            name: "RTU",
            protocol: "rtu",
            baudRate: 9600,
            dataBits: 8,
            stopBits: 1,
            parity: "none",
            flowControl: "off",
            requestTimeoutMs: 1000,
            retryCount: 0,
            recentPortHint: null,
          },
        }),
      ),
    ).toEqual({ ok: true, value: null });
    await row()
      .getByRole("switch", { name: /^Poll row/ })
      .click();
    await expect(row().locator('[data-polling-state="success"]')).toBeVisible();
    console.log("[lifecycle] polling active");

    // An editor switch flushes the workspace through the normal visibility path.
    await command(page, "File: New Untitled Text File");
    await command(page, "Mamep2026");
    await command(page, "Developer: Reload Window");
    // Serializer must restore the panel without another open command.
    await expect.poll(async () => page.frames().includes(frame)).toBe(false);
    frame = await frameFor(page);
    console.log("[lifecycle] serializer Webview ready");
    await expect(row().locator('[data-register-cell="name"]')).toHaveAttribute(
      "data-committed-value",
      "Lifecycle snapshot",
    );
    await expect(
      row().getByRole("switch", { name: /^Poll row/ }),
    ).not.toBeChecked();
    expect(
      await frame.evaluate(() =>
        (
          window as unknown as { mamepHost: Bridge }
        ).mamepHost.sessionGetState(),
      ),
    ).toEqual({ ok: true, value: { connectionState: "disconnected" } });
    await expect(frame.locator(".ant-layout-header")).toContainText("Offline");
    await command(page, "View: Close Editor");
    await command(page, "Mamep2026");
    frame = await frameFor(page);
    await expect(row().locator('[data-register-cell="name"]')).toHaveAttribute(
      "data-committed-value",
      "Lifecycle snapshot",
    );
    await expect(frame.locator(".ant-layout-header")).toContainText("Offline");
    await info.attach("offline-snapshot", {
      body: JSON.stringify({
        serializer: "offline",
        reopen: "offline",
        pollingEnabled: false,
        snapshotName: "Lifecycle snapshot",
      }),
      contentType: "application/json",
    });
  } finally {
    const trace = info.outputPath("lifecycle.zip");
    await app.context().tracing.stop({ path: trace });
    await info.attach("lifecycle", {
      path: trace,
      contentType: "application/zip",
    });
    await app.close();
    await rm(target, { recursive: true, force: true });
  }
});

test("real Webview renders changing TCP data while pasting multiple rows and columns", async () => {
  const info = test.info();
  // Cover the full 180-second test budget at a 5ms response delay without truncation.
  const peer = await createPollingPeer(100_000);
  const { app, target } = await openWorkbench(false).catch(
    async (error: unknown) => {
      await peer.close();
      throw error;
    },
  );
  let clipboardBefore: string | undefined;
  let frame: Frame | undefined;
  let verified = false;
  const observed: Array<{ text: string; at: number }> = [];
  try {
    // Snapshotting every action during fast updates can dominate the measured UI.
    // Keep API tracing; retain bounded DOM observations and wire evidence separately.
    await app
      .context()
      .tracing.start({ screenshots: false, snapshots: false, sources: true });
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1600, height: 1000 });
    await command(page, "Mamep2026");
    frame = await frameFor(page);
    const formats = await app.evaluate(({ clipboard }) =>
      clipboard.availableFormats(),
    );
    if (formats.some((format) => format !== "text/plain")) {
      throw new Error(
        "This clipboard test requires an empty or plain-text clipboard; other formats will not be overwritten.",
      );
    }
    clipboardBefore = await app.evaluate(({ clipboard }) =>
      clipboard.readText(),
    );
    // Virtual DOM counts are not dataset counts; keep the paste fixture fully visible.
    const activeTable = frame.locator(
      ".register-table-tabs .ant-tabs-content-active",
    );
    await activeTable.locator(".ant-table-thead .ant-checkbox-input").check();
    await page.keyboard.press("Delete");
    await expect(activeTable.locator("[data-row-key]")).toHaveCount(0);
    await page.keyboard.press("Control+i");
    await expect(activeTable.locator("[data-row-key]")).toHaveCount(1);
    await frame
      .getByRole("button", { name: "Connection settings", exact: true })
      .click();
    await startTcpPolling(frame, peer.port);
    await frame.evaluate(() => {
      const root = document.querySelector(
        ".register-table-tabs .ant-tabs-content-active",
      );
      if (root === null) throw new Error("Missing active table");
      const values: TableUpdateProbe["values"] = [];
      const observer = new MutationObserver(() => {
        const text = root
          .querySelector('[data-register-cell="data"]')
          ?.getAttribute("data-committed-value");
        if (text && text !== values.at(-1)?.text && values.length < 2048) {
          values.push({ text, at: performance.now() });
        }
      });
      observer.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-committed-value"],
      });
      (
        window as unknown as { __tableUpdateProbe: TableUpdateProbe }
      ).__tableUpdateProbe = { values, observer };
    });
    const observedValues = () =>
      frame?.evaluate(
        () =>
          (window as unknown as { __tableUpdateProbe: TableUpdateProbe })
            .__tableUpdateProbe.values,
      );
    const rows = frame.locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    );
    const initialRows = await rows.count();
    await rows.last().locator(".ant-table-selection-column input").check();
    peer.setDelay(5);
    peer.setIncrementingValues(0x2000);
    await expect
      .poll(async () => (await observedValues())?.length ?? 0, {
        timeout: 20_000,
      })
      .toBeGreaterThanOrEqual(10);
    const beforePaste = peer.completed;
    const csv =
      'Name,Address,Data,Type,Comment\n"Pasted, A",4,00AB,hex,"First, field"\nPasted B,6-7,1234 ABCD,hex,Range field';
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), csv);
    await page.keyboard.press("Control+v");
    await expect(rows).toHaveCount(initialRows + 2);
    // Read the pasted fields together to avoid one cross-process round trip per cell.
    await expect
      .poll(() =>
        rows.evaluateAll(
          (elements, offset) =>
            elements.slice(offset).map((row) => ({
              fields: ["name", "address", "data", "comment"].map((column) =>
                row
                  .querySelector(`[data-register-cell="${column}"]`)
                  ?.getAttribute("data-committed-value"),
              ),
              type: row
                .querySelector('[data-register-cell="type"]')
                ?.textContent?.trim(),
              polling: row
                .querySelector('[role="switch"][aria-label^="Poll row"]')
                ?.getAttribute("aria-checked"),
            })),
          initialRows,
        ),
      )
      .toEqual([
        {
          fields: ["Pasted, A", "4", "00AB", "First, field"],
          type: "HEX",
          polling: "false",
        },
        {
          fields: ["Pasted B", "6-7", "1234 ABCD", "Range field"],
          type: "HEX",
          polling: "false",
        },
      ]);
    await expect.poll(() => peer.completed).toBeGreaterThan(beforePaste + 3);
    const pollingRow = rows.first();
    await expect(
      pollingRow.getByRole("switch", { name: /^Poll row/ }),
    ).toBeChecked();
    peer.expectClientDisconnect();
    await frame.getByRole("button", { name: /^Online.*Disconnect$/ }).click();
    await expect.poll(() => peer.connections).toBe(0);
    await peer.expectQuiet();
    peer.assertSerial();
    await info.attach("table-after-paste", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    observed.push(...((await observedValues()) ?? []));
    expect(observed.length).toBeGreaterThanOrEqual(10);
    const responses = new Set(
      peer.events
        .filter((event) => event.direction === "response")
        .map((event) => event.hex.slice(-4).toUpperCase()),
    );
    for (const value of observed) expect(responses.has(value.text)).toBe(true);
    await info.attach("table-update-observations", {
      body: JSON.stringify({
        values: observed,
        pastedRows: 2,
        columnsPerRow: 5,
        beforePaste,
        completed: peer.completed,
        requestedPeerDelayMs: 5,
      }),
      contentType: "application/json",
    });
    verified = true;
  } finally {
    try {
      try {
        await frame?.evaluate(() =>
          (
            window as unknown as { __tableUpdateProbe?: TableUpdateProbe }
          ).__tableUpdateProbe?.observer.disconnect(),
        );
      } finally {
        if (clipboardBefore !== undefined) {
          await app.evaluate(
            ({ clipboard }, text) => clipboard.writeText(text),
            clipboardBefore,
          );
        }
      }
    } finally {
      try {
        await peer.attach(info, { observedCount: observed.length });
        const diagnosticPage = frame ?? app.windows()[0];
        if (!verified && diagnosticPage !== undefined) {
          await info.attach("failed-webview", {
            body: await diagnosticPage
              .locator("body")
              .innerText({ timeout: 5000 }),
            contentType: "text/plain",
          });
        }
        await app
          .context()
          .tracing.stop({ path: info.outputPath("table-updates.zip") });
      } finally {
        try {
          await app.close();
        } finally {
          await peer.close();
          await rm(target, { recursive: true, force: true });
        }
      }
    }
  }
});
