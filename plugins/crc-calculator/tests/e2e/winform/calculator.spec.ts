import { expect } from "@playwright/test";
import { dismissConnection, test } from "@mamep2026/e2e-fixtures/winform";
import {
  calculatorView,
  checkCalculation,
  install,
  openCalculator,
  waitForBrowserSave,
} from "../helpers";

test("the installed calculator restores its input after WinForm restarts", async ({
  app,
  host,
}) => {
  await dismissConnection(app);
  await install(app);
  await checkCalculation(app);
  await waitForBrowserSave(app);
  const next = await host.restart();
  await dismissConnection(next);
  await openCalculator(next);
  await expect(
    calculatorView(next).getByLabel(/^(Input data|输入数据)$/, { exact: true }),
  ).toHaveValue("31 32 33 34 35 36 37 38 39");
  await checkCalculation(next);
});
