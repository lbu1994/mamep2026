import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createDesktopHarness } from "@mamep2026/e2e-fixtures/desktop-app";
import {
  calculatorView,
  artifact,
  checkCalculation,
  openCalculator,
  openSettings,
  closeSettings,
} from "../helpers";

test("production VSCode reviews the package, calculates and restores after restart", async () => {
  const harness = await createDesktopHarness("vscode");
  try {
    const first = await harness.launch();
    const bundle = JSON.parse(await readFile(artifact, "utf8"));
    // Seed unapproved content through the real host store; the UI must obtain consent.
    const saved = await first.ui.evaluate(async (data) => {
      const host = Reflect.get(window, "mamepHost") as {
        pluginStoreSave(value: unknown): Promise<{ ok: boolean }>;
      };
      return host.pluginStoreSave({
        schemaVersion: 0,
        plugins: [
          {
            manifest: data.manifest,
            resources: data.resources,
            integrity: data.integrity,
            enabled: false,
            executionMode: "isolated",
          },
        ],
      });
    }, bundle);
    expect(saved.ok).toBe(true);
    // VSCode acknowledges globalState.update before its delayed SQLite write.
    // Relaunch only after the isolated profile contains the unapproved fixture.
    const stateFile = path.join(harness.directory, "user-data/User/globalStorage/state.vscdb");
    await expect.poll(() => {
      const database = new DatabaseSync(stateFile, { readOnly: true });
      try {
        const row = database.prepare("SELECT value FROM ItemTable WHERE key = ?")
          .get("mamep2026.mamep2026");
        if (typeof row?.value !== "string") return null;
        return JSON.parse(row.value)["mamep2026.plugins.v0"];
      } finally {
        database.close();
      }
    }, { timeout: 15000 }).toMatchObject({
      plugins: [{ manifest: { id: bundle.manifest.id }, enabled: false }],
    });
    const second = await harness.launch();
    await openSettings(second.ui);
    await second.ui
      .locator(".settings-modal")
      .getByRole("tab", { name: "Plugins" })
      .click();
    const row = second.ui
      .getByTestId("plugin-manager")
      .locator(".ant-listy-item")
      .filter({ hasText: "CRC Calculator" });
    await row.getByRole("button", { name: "Review permissions" }).click();
    const confirm = second.ui
      .locator(".ant-modal-container")
      .filter({ hasText: "Install this plugin?" });
    await confirm.getByRole("button", { name: "Install", exact: true }).click();
    await expect(confirm).toBeHidden();
    await closeSettings(second.ui);
    await checkCalculation(second.ui);
    await expect
      .poll(() =>
        second.ui.evaluate(async () => {
          const host = Reflect.get(window, "mamepHost") as {
            workspaceLoad(): Promise<{
              ok: boolean;
              value?: { content: string };
            }>;
          };
          const saved = await host.workspaceLoad();
          if (!saved.ok) throw new Error("Workspace load failed.");
          return saved.value?.content ?? "";
        }),
      )
      .toContain("31 32 33 34 35 36 37 38 39");
    const third = await harness.launch();
    await openCalculator(third.ui);
    await expect(
      calculatorView(third.ui).getByLabel("Input data", { exact: true }),
    ).toHaveValue("31 32 33 34 35 36 37 38 39");
  } finally {
    await harness.dispose();
  }
});
