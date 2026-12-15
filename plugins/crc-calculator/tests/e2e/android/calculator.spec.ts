import { expect, test } from "@playwright/test";
import {
  openAppSession,
  dismissConnectionSettings,
} from "@mamep2026/e2e-android/app";
import {
  calculatorView,
  install,
  checkCalculation,
  openCalculator,
  waitForBrowserSave,
} from "../helpers";

test("Android installs the calculator and restores input in the real Webview", async () => {
  const session = await openAppSession();
  try {
    await dismissConnectionSettings(session.page);
    await install(session.page);
    await checkCalculation(session.page);
    await waitForBrowserSave(session.page);
    await session.page.reload();
    await dismissConnectionSettings(session.page);
    await openCalculator(session.page);
    await expect(
      calculatorView(session.page).getByLabel("Input data", { exact: true }),
    ).toHaveValue("31 32 33 34 35 36 37 38 39");
    expect(session.consoleErrors).toEqual([]);
  } finally {
    await session.close();
  }
});
