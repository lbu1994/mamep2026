import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, type Frame } from "@playwright/test";
import { connectDesktopTcp } from "@mamep2026/e2e-fixtures/desktop-app";
import { createHash } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { pathToFileURL } from "node:url";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import {
  executableFixture,
  probeManifest,
  probeSource,
} from "@mamep2026/e2e-fixtures/storage-probe";
import {
  applicationStorageContent,
  copyWorkspaceToBackup,
  readApplicationStorage,
} from "@mamep2026/e2e-fixtures/storage-helpers";
import {
  approve,
  expectApproval,
  EXTENSION_ID,
  loadStore,
  loadWorkspace,
  pluginRow,
  ROOT,
  saveStore,
  seedLegacyWorkspace,
  storageTest,
  unapproved,
  type Plugin,
  type Result,
  type StorageBridge,
  type Store,
} from "./storage-harness";

storageTest(
  "TCP plugin codec and revocation cross the production Webview bridge",
  async ({ run }, info) => {
    // Reuse the same explicit TCP codec as the Electron production routing test.
    const entryPath = path.join(
      ROOT,
      "tests/e2e-electron/fixtures/tcp-plugin.mjs",
    );
    const entry: { manifest: Plugin["manifest"] } = await import(
      pathToFileURL(entryPath).href
    );
    const record = unapproved(
      entry.manifest.id,
      entry.manifest.name,
      await readFile(entryPath, "utf8"),
    );
    record.manifest = entry.manifest;
    record.integrity = executableFixture(
      record.manifest,
      record.resources[0].content,
    ).integrity;
    record.executionMode = "same-process";
    const received: number[][] = [];
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      let pending = Buffer.alloc(0);
      socket.on("data", (chunk) => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 7) {
          const length = pending.readUInt16BE(4) + 6;
          if (pending.length < length) return;
          const request = pending.subarray(0, length);
          pending = pending.subarray(length);
          received.push([...request]);
          // One register with a fixed independent value; preserve the request transaction and unit.
          socket.write(
            Buffer.from([
              request[0] ?? 0,
              request[1] ?? 0,
              0,
              0,
              0,
              5,
              request[6] ?? 0,
              request[7] ?? 0,
              2,
              0x12,
              0x34,
            ]),
          );
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const endpoint = server.address();
    if (endpoint === null || typeof endpoint === "string")
      throw new Error("Missing TCP fixture endpoint");
    let frame: Frame | undefined;
    try {
      frame = await run.launch();
      await saveStore(frame, { schemaVersion: 0, plugins: [record] });
      await run.close();
      frame = await run.launch();
      const closeDrawer = (ui: Frame) => ui.locator(".settings-modal .ant-modal-close").click();
      const openPlugins = async (ui: Frame) => {
        await ui.getByRole("button", { name: "Settings", exact: true }).click();
        await ui.locator(".settings-modal").getByRole("tab", { name: "Plugins" }).click();
      };
      await closeDrawer(frame);
      await connectDesktopTcp(frame, endpoint.port);
      await openPlugins(frame);
      await approve(frame, record.manifest.name, "same-process");
      await expect(
        frame.getByTestId(`host-plugin-state-${record.manifest.id}`),
      ).toContainText("Host: active");
      await closeDrawer(frame);
      await groupTablesByType(frame);
      await frame.getByRole("button", { name: "TCP fixture", exact: true }).click();
      await openPlugins(frame);
      const read = (target: Frame) =>
        target.evaluate(async () => {
          const rows = [
            { key: "vendor-row", sheetId: "vendor-sheet", address: 10 },
          ];
          const route = {
            unitAddress: 1,
            protocol: "tcp-routing-fixture:fixture-tcp",
            addressTransform: {
              transformId: "tcp-routing-fixture:offset",
              enabled: true,
              parameters: { offset: 5 },
            },
          };
          const bridge = (
            window as unknown as {
              mamepHost: {
                onEvent(
                  listener: (event: { kind: string; payload: unknown }) => void,
                ): () => void;
                sessionBatchRead(
                  id: string,
                  requestRows: typeof rows,
                  requestRoute: typeof route,
                ): Promise<
                  Result<{
                    summary: { successCount: number; cancelledCount: number };
                  }>
                >;
              };
            }
          ).mamepHost;
          const events: unknown[] = [];
          const unsubscribe = bridge.onEvent((event) => {
            if (event.kind === "poll-result") events.push(event.payload);
          });
          try {
            const response = await bridge.sessionBatchRead(
              "vendor-tcp-read",
              rows,
              route,
            );
            return { response, events };
          } finally {
            unsubscribe();
          }
        });
      const result = await read(frame);
      expect(result).toMatchObject({
        response: { ok: true, value: { summary: { successCount: 1 } } },
      });
      expect(result.events).toContainEqual(
        expect.objectContaining({
          key: "vendor-row",
          address: 10,
          result: { ok: true, value: 0x1234 },
        }),
      );
      expect(received).toHaveLength(1);
      expect(received[0]?.slice(2)).toEqual([0, 0, 0, 6, 1, 65, 0, 15, 0, 1]);
      await pluginRow(frame, record.manifest.name).getByRole("switch").click();
      await expect(
        frame.getByTestId(`host-plugin-state-${record.manifest.id}`),
      ).toContainText("Host: disabled");
      const revoked = await read(frame);
      expect(revoked).toMatchObject({
        response: { ok: false, error: { code: "REQUEST_ROUTE_PROTOCOL_MISMATCH" } },
      });
      expect(received).toHaveLength(1);
      await pluginRow(frame, record.manifest.name).getByRole("button", { name: "Uninstall", exact: true }).click();
      await frame.getByRole("dialog", { name: "Uninstall this plugin?" }).getByRole("button", { name: "Uninstall", exact: true }).click();
      await expect(pluginRow(frame, record.manifest.name)).toHaveCount(0);
      await run.close();
      frame = await run.launch();
      await closeDrawer(frame);
      await connectDesktopTcp(frame, endpoint.port);
      await frame.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1", exact: true }).click();
      const address = /^Address.*row 1,/;
      await frame.getByRole("button", { name: address }).click();
      const input = frame.getByRole("textbox", { name: address });
      await input.fill("1000");
      await input.press("Enter");
      await frame.getByRole("button", { name: /^Read row 1(,|$)/ }).click();
      await expect(frame.getByRole("button", { name: /^Data, row 1,/ })).toHaveText("1234");
      expect(received).toHaveLength(2);
      expect(received[1]?.slice(2)).toEqual([0, 0, 0, 6, 1, 3, 3, 232, 0, 1]);
      await info.attach("tcp-plugin-requests", {
        body: JSON.stringify({ received, result, revoked }, null, 2),
        contentType: "application/json",
      });
    } finally {
      try {
        if (frame !== undefined && !frame.isDetached())
          await frame.evaluate(() =>
            (
              window as unknown as {
                mamepHost: { sessionDisconnect(): Promise<Result<null>> };
              }
            ).mamepHost.sessionDisconnect(),
          );
      } finally {
        for (const socket of sockets) socket.destroy();
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    }
  },
);

storageTest(
  "production Webview read-only storage probe and disabled restart",
  async ({ run }, info) => {
    let frame = await run.launch();
    const probe = unapproved(probeManifest.id, probeManifest.name, probeSource);
    probe.manifest = probeManifest;
    probe.integrity = executableFixture(probeManifest, probeSource).integrity;
    await saveStore(frame, { schemaVersion: 0, plugins: [probe] });
    await run.close();
    frame = await run.launch();
    const hostBefore = applicationStorageContent({
      workspace: await loadWorkspace(frame),
    });
    await seedLegacyWorkspace(frame, await loadWorkspace(frame));
    const backupResult = await frame.evaluate(() =>
      (
        window as unknown as { mamepHost: StorageBridge }
      ).mamepHost.workspaceCreateBackup(),
    );
    expect(backupResult.ok).toBe(true);
    await copyWorkspaceToBackup(frame);
    const before = applicationStorageContent(
      await readApplicationStorage(frame),
    );
    expect(before["workspace-backup"]).toEqual(before.workspace);
    expect(before.plugins).toBeNull();
    await approve(frame, probe.manifest.name);
    await expect(
      frame.locator('iframe[title="Plugin runtime"]'),
    ).toHaveAttribute("sandbox", "allow-scripts");
    const installed = await loadStore(frame);
    const approved = installed.plugins.find(
      (entry) => entry.manifest.id === probe.manifest.id,
    );
    if (approved === undefined) throw new Error("Approved record missing");
    expectApproval(approved);
    expect(await loadStore(frame)).toEqual(installed);
    expect(
      applicationStorageContent({ workspace: await loadWorkspace(frame) }),
    ).toEqual(hostBefore);
    expect(
      applicationStorageContent(await readApplicationStorage(frame)),
    ).toEqual(before);
    await run.close();
    expect(run.diskStore()).toEqual(installed);
    frame = await run.launch();
    await expect(
      pluginRow(frame, probe.manifest.name).getByRole("switch"),
    ).toHaveAttribute("aria-checked", "true");
    await expect(
      frame.locator('iframe[title="Plugin runtime"]'),
    ).toHaveAttribute("sandbox", "allow-scripts");
    expect(await loadStore(frame)).toEqual(installed);
    expect(
      applicationStorageContent({ workspace: await loadWorkspace(frame) }),
    ).toEqual(hostBefore);
    expect(
      applicationStorageContent(await readApplicationStorage(frame)),
    ).toEqual(before);
    await pluginRow(frame, probe.manifest.name).getByRole("switch").click();
    await expect(frame.locator('iframe[title="Plugin runtime"]')).toHaveCount(
      0,
    );
    await expect
      .poll(
        async () =>
          (await loadStore(frame)).plugins.find(
            (entry) => entry.manifest.id === probe.manifest.id,
          )?.enabled,
      )
      .toBe(false);
    const disabled = await loadStore(frame);
    await run.close();
    expect(run.diskStore()).toEqual(disabled);
    frame = await run.launch();
    await expect(
      pluginRow(frame, probe.manifest.name).getByRole("switch"),
    ).toHaveAttribute("aria-checked", "false");
    await expect(frame.locator('iframe[title="Plugin runtime"]')).toHaveCount(
      0,
    );
    expect(await loadStore(frame)).toEqual(disabled);
    await pluginRow(frame, probe.manifest.name).getByRole("switch").click();
    await expect(
      frame.locator('iframe[title="Plugin runtime"]'),
    ).toHaveAttribute("sandbox", "allow-scripts");
    await expect(
      pluginRow(frame, probe.manifest.name).getByRole("switch"),
    ).toHaveAttribute("aria-checked", "true");
    await info.attach("storage-snapshots", {
      body: JSON.stringify({ before, installed, disabled }, null, 2),
      contentType: "application/json",
    });
  },
);

storageTest(
  "workspace host state survives restart and ignores a retained legacy snapshot",
  async ({ run }, info) => {
    let frame = await run.launch();
    const workspace = await loadWorkspace(frame);
    workspace.notes = "Host storage restart regression";
    const saved = await frame.evaluate(
      (content) =>
        (
          window as unknown as { mamepHost: StorageBridge }
        ).mamepHost.workspaceSave(content),
      JSON.stringify(workspace),
    );
    expect(saved.ok).toBe(true);
    await seedLegacyWorkspace(frame, {
      ...workspace,
      notes: "Stale IndexedDB copy",
    });
    await run.close();
    frame = await run.launch();
    const restored = await loadWorkspace(frame);
    expect(restored.notes).toBe("Host storage restart regression");
    expect((await readApplicationStorage(frame)).workspace).toMatchObject({
      notes: "Stale IndexedDB copy",
    });
    expect(
      await frame.evaluate(() =>
        (
          window as unknown as { mamepHost: StorageBridge }
        ).mamepHost.sessionGetState(),
      ),
    ).toEqual({ ok: true, value: { connectionState: "disconnected" } });
    await info.attach("workspace-storage", {
      body: JSON.stringify(
        { restored, legacy: await readApplicationStorage(frame) },
        null,
        2,
      ),
      contentType: "application/json",
    });
  },
);

storageTest(
  "real globalState restart rejects changed consent before Webview and Node imports",
  async ({ run }, info) => {
    const cases = [
      "intact",
      "disabled",
      "source",
      "mode",
      "approval",
      "manifest",
    ] as const;
    const records = cases.map((change) => {
      const id = `consent-${change}`;
      const record = unapproved(id, `Consent ${change}`, "");
      record.manifest.platform.node = true;
      record.manifest.executionRequirements = {
        version: 0,
        requiredExecution: change === "mode" ? "isolated" : "same-process",
      };
      // Top-level markers detect imports even when activate later fails or is never called.
      record.resources[0].content = `
if (typeof document !== "undefined") document.documentElement.setAttribute("data-${id}", "imported");
if (typeof process !== "undefined" && process.versions?.node) {
  const fs = await import("node:fs"); fs.appendFileSync(${JSON.stringify(path.join(run.directory, `${id}.txt`))}, "imported\\n");
}
export const manifest = ${JSON.stringify(record.manifest)};
export function activate() {}
`;
      record.integrity = executableFixture(
        record.manifest,
        record.resources[0].content,
      ).integrity;
      return record;
    });
    let frame = await run.launch();
    await saveStore(frame, { schemaVersion: 0, plugins: records });
    await run.close();
    frame = await run.launch();
    for (const change of cases)
      await approve(
        frame,
        `Consent ${change}`,
        change === "mode" ? "isolated" : "same-process",
      );
    const approved = await loadStore(frame);
    for (const record of approved.plugins) expectApproval(record);
    for (const change of cases.filter((item) => item !== "mode")) {
      await expect(frame.locator("html")).toHaveAttribute(
        `data-consent-${change}`,
        "imported",
      );
      await expect
        .poll(() =>
          readFile(
            path.join(run.directory, `consent-${change}.txt`),
            "utf8",
          ).catch(() => ""),
        )
        .toContain("imported");
    }
    await run.close();
    expect(run.diskStore()).toEqual(approved);
    for (const change of cases)
      await rm(path.join(run.directory, `consent-${change}.txt`), {
        force: true,
      });
    frame = await run.launch();
    expect(await loadStore(frame)).toEqual(approved);
    for (const change of cases.filter((item) => item !== "mode")) {
      await expect(frame.locator("html")).toHaveAttribute(
        `data-consent-${change}`,
        "imported",
      );
      await expect
        .poll(() =>
          readFile(
            path.join(run.directory, `consent-${change}.txt`),
            "utf8",
          ).catch(() => ""),
        )
        .toContain("imported");
    }
    await pluginRow(frame, "Consent disabled").getByRole("switch").click();
    await expect
      .poll(
        async () =>
          (await loadStore(frame)).plugins.find(
            (entry) => entry.manifest.id === "consent-disabled",
          )?.enabled,
      )
      .toBe(false);
    const changed = await loadStore(frame);
    for (const record of changed.plugins) {
      if (record.manifest.id === "consent-source")
        record.resources[0].content += "\n// Changed source bytes.\n";
      if (record.manifest.id === "consent-mode")
        record.executionMode = "same-process";
      if (record.manifest.id === "consent-approval") delete record.approval;
      if (record.manifest.id === "consent-manifest")
        record.manifest.description += " Changed.";
    }
    // This is trusted-driver corruption, not a claim that an isolated plugin can reach globalState.
    await saveStore(frame, changed);
    await run.close();
    expect(run.diskStore()).toEqual(changed);
    for (const change of cases)
      await rm(path.join(run.directory, `consent-${change}.txt`), {
        force: true,
      });
    frame = await run.launch();
    await expect(frame.locator("html")).toHaveAttribute(
      "data-consent-intact",
      "imported",
    );
    await expect
      .poll(() =>
        readFile(path.join(run.directory, "consent-intact.txt"), "utf8").catch(
          () => "",
        ),
      )
      .toContain("imported");
    for (const change of cases.filter((item) => item !== "intact")) {
      const row = pluginRow(frame, `Consent ${change}`);
      await expect(row.getByRole("switch")).toHaveAttribute(
        "aria-checked",
        "false",
      );
      if (change !== "disabled")
        await expect(
          row.getByRole("button", { name: "Review permissions" }),
        ).toBeVisible();
      await expect(frame.locator("html")).not.toHaveAttribute(
        `data-consent-${change}`,
        "imported",
      );
      await expect(
        readFile(path.join(run.directory, `consent-${change}.txt`), "utf8"),
      ).rejects.toMatchObject({ code: "ENOENT" });
    }
    await expect(frame.locator('iframe[title="Plugin runtime"]')).toHaveCount(
      0,
    );
    const restored = await loadStore(frame);
    for (const record of changed.plugins) {
      const actual = restored.plugins.find(
        (entry) => entry.manifest.id === record.manifest.id,
      );
      expect(actual?.resources[0].content).toBe(record.resources[0].content);
      expect(actual?.executionMode).toBe(record.executionMode);
    }
    await info.attach("consent-snapshots", {
      body: JSON.stringify({ approved, changed, restored }, null, 2),
      contentType: "application/json",
    });
  },
);

storageTest(
  "legacy plugins are discarded and cannot return after restart",
  async ({ run }, info) => {
    const source = `\uFEFF// ${"x".repeat(2 * 1024 * 1024)}\r\nexport function activate() {}\r\n`;
    const legacy: Store = {
      schemaVersion: 0,
      plugins: [unapproved("large-legacy", "Large legacy", source)],
    };
    let frame = await run.launch();
    await saveStore(frame, { schemaVersion: 0, plugins: [] });
    await run.close();
    run.seedLegacyStore(legacy);
    frame = await run.launch();
    expect(await loadStore(frame)).toEqual({ schemaVersion: 0, plugins: [] });
    await run.close();
    expect(run.diskStore()).toEqual({ schemaVersion: 0, plugins: [] });
    frame = await run.launch();
    expect(await loadStore(frame)).toEqual({ schemaVersion: 0, plugins: [] });
    await saveStore(frame, { schemaVersion: 0, plugins: [] });
    await run.close();
    expect(run.diskStore()).toEqual({ schemaVersion: 0, plugins: [] });
    await expect(
      readFile(
        path.join(
          run.directory,
          "user-data/User/globalStorage",
          EXTENSION_ID,
          "plugin-sources-v0",
          `${createHash("sha256").update(source).digest("hex")}.mjs`,
        ),
      ),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await info.attach("legacy-plugin-disposal", {
      body: JSON.stringify({
        sourceBytes: Buffer.byteLength(source),
        restarts: run.pids,
        removed: true,
      }),
      contentType: "application/json",
    });
  },
);
