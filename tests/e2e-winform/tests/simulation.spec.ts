import { expect, type Page } from "@playwright/test";
import { dismissConnection, test } from "@mamep2026/e2e-fixtures/winform";
import {
  simulationButton,
  readSimulation,
  writeSimulation,
} from "@mamep2026/e2e-fixtures/simulation";

async function open(parent: Page) {
  await dismissConnection(parent);
  const button = await simulationButton(parent);
  const [sim] = await Promise.all([
    parent.context().waitForEvent("page", { timeout: 12000 }),
    button.click(),
  ]);
  await expect(sim).toHaveURL("https://mamep.local/index.html?simulation=1");
  return sim;
}
test("a second WebView2 retains virtual values across EXE restarts", async ({
  app,
  host,
}) => {
  const sim = await open(app);
  await writeSimulation(sim, "2847");
  await expect(app.getByText("Speed Setpoint", { exact: true })).toHaveCount(0);
  await app.bringToFront();
  const next = await host.restart();
  await readSimulation(await open(next), "2847");
  await next.bringToFront();
});
