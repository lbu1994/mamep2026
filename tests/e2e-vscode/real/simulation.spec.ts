import { expect, type Frame } from "@playwright/test";
import { storageTest } from "./storage-harness";
import {
  simulationButton,
  readSimulation,
  writeSimulation,
} from "@mamep2026/e2e-fixtures/simulation";

async function open(parent: Frame) {
  const button = await simulationButton(parent);
  await button.click();
  let simulation: Frame | undefined;
  await expect
    .poll(
      async () => {
        for (const frame of parent.page().frames()) {
          if (!frame.url().startsWith("vscode-webview://") || frame === parent)
            continue;
          if (
            await frame
              .locator("html[data-simulation='1']")
              .count()
              .catch(() => 0)
          ) {
            simulation = frame;
            return true;
          }
        }
        return false;
      },
      { timeout: 20000 },
    )
    .toBe(true);
  if (!simulation) throw Error("Missing simulation panel");
  return simulation;
}
storageTest(
  "simulation survives VSCode restart in a separate production Webview",
  async ({ run }) => {
    const parent = await run.launch();
    await writeSimulation(await open(parent), "2847");
    await expect(
      parent.getByText("Speed Setpoint", { exact: true }),
    ).toHaveCount(0);
    await run.close();
    const next = await run.launch();
    await readSimulation(await open(next), "2847");
  },
);
