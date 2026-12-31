import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  launchIsolatedElectron,
  closeIsolatedElectron,
} from "../launch-isolated-electron";
import {
  simulationButton,
  readSimulation,
  writeSimulation,
} from "@mamep2026/e2e-fixtures/simulation";

test("simulation uses a separate window, bridge and device file", async () => {
  const { app, userDataDir } = await launchIsolatedElectron({
    executablePath: createRequire(import.meta.url)("electron"),
    mainEntry: "dist-electron/main.js",
    cwd: path.resolve(import.meta.dirname, "../../.."),
  });
  try {
    const normal = await app.firstWindow();
    await normal
      .getByRole("dialog", { name: /Connection Settings|连接设置/ })
      .locator(".ant-modal-close")
      .click({ timeout: 15000 });
    const launch = await simulationButton(normal);
    const [sim] = await Promise.all([
      app.waitForEvent("window", { timeout: 12000 }),
      launch.click(),
    ]);
    await writeSimulation(sim, "2847");
    await expect
      .poll(
        async () =>
          JSON.parse(
            await readFile(
              path.join(userDataDir, "simulation", "device.json"),
              "utf8",
            ),
          ).cells,
      )
      .toContainEqual([1, "holding-register", 5, 2847]);
    await sim.close();
    const [next] = await Promise.all([
      app.waitForEvent("window", { timeout: 12000 }),
      launch.click(),
    ]);
    await readSimulation(next, "2847");
    await expect(normal.locator(".connection-cluster__button")).toHaveAttribute(
      "data-conn-state",
      "disconnected",
    );
    await expect(
      normal.getByText("Speed Setpoint", { exact: true }),
    ).toHaveCount(0);
  } finally {
    await closeIsolatedElectron(app, userDataDir);
  }
});
