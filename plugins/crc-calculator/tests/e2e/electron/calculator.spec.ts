import { expect, test } from "@playwright/test";
import { createDesktopHarness } from "@mamep2026/e2e-fixtures/desktop-app";
import {
  artifact,
  install,
  checkCalculation,
  openCalculator,
} from "../helpers";

test("desktop installation, isolated calculation and restart restore", async () => {
  const harness = await createDesktopHarness("electron");
  try {
    const first = await harness.launch();
    await first.app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [filePath],
      });
    }, artifact);
    await install(first.ui, true);
    await checkCalculation(first.ui);
    // Closing uses the application's autosave flush path.
    await harness.close();
    const second = await harness.launch();
    await openCalculator(second.ui);
    await expect(
      second.ui.getByLabel("Input data", { exact: true }),
    ).toHaveValue("31 32 33 34 35 36 37 38 39");
    await checkCalculation(second.ui);
  } finally {
    await harness.dispose();
  }
});
