import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createDesktopHarness } from "@mamep2026/e2e-fixtures/desktop-app";
import {
  calculatorView,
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
    // 输入经 500ms autosave debounce 落盘；关闭前等待 workspace.json 写入，
    // 避免与 debounce 竞争（同 tests/e2e-electron 的 workspace-persistence 做法）。
    await expect
      .poll(() =>
        readFile(path.join(harness.directory, "workspace.json"), "utf8").catch(
          () => "",
        ),
      )
      .toContain("31 32 33 34 35 36 37 38 39");
    await harness.close();
    const second = await harness.launch();
    await openCalculator(second.ui);
    await expect(
      calculatorView(second.ui).getByLabel(/^(Input data|输入数据)$/, { exact: true }),
    ).toHaveValue("31 32 33 34 35 36 37 38 39");
    await checkCalculation(second.ui);
  } finally {
    await harness.dispose();
  }
});
