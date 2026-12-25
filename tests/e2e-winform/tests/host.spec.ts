import { expect } from "@playwright/test";
import { test } from "@mamep2026/e2e-fixtures/winform";
import { request } from "../bridge";

test("loads the production WebView2 page with Web Serial and no Node or Electron APIs", async ({
  app,
}) => {
  expect(
    await app.evaluate(() => ({
      secure: isSecureContext,
      serial: "serial" in navigator,
      marker: Reflect.get(window, "mamepWinForm"),
      frozen: Object.isFrozen(Reflect.get(window, "mamepWinForm")),
      exposed: ["require", "process", "mamepHost"].filter(
        (key) => key in window,
      ),
    })),
  ).toEqual({
    secure: true,
    serial: true,
    marker: {
      platform: "winform",
      bridgeVersion: 0,
      locale: expect.any(String),
    },
    frozen: true,
    exposed: [],
  });
  const dialog = app.getByRole("dialog", { name: /^(Connection Settings|连接设置)$/ });
  await expect(dialog.getByText(/^(Click to select serial port|点击选择串口)$/)).toBeVisible();
  await expect(dialog.getByText("Modbus TCP")).toBeVisible();
});

test("native bridge restricts methods and restores keep-awake after use", async ({
  app,
}) => {
  expect(await request(app, "openSerial", {})).toMatchObject({
    ok: false,
    error: { code: "UNSUPPORTED_METHOD" },
  });
  expect(
    await request(app, "openTcp", {
      host: "127.0.0.1",
      port: 0,
      connectTimeoutMs: 1000,
    }),
  ).toMatchObject({ ok: false, error: { code: "BRIDGE_PAYLOAD_INVALID" } });
  expect(await request(app, "write", { data: "AQ==" })).toMatchObject({
    ok: false,
    error: { code: "NOT_OPEN" },
  });
  try {
    expect(
      await request(app, "setKeepScreenOn", { enabled: true }),
    ).toMatchObject({ ok: true });
  } finally {
    expect(
      await request(app, "setKeepScreenOn", { enabled: false }),
    ).toMatchObject({ ok: true });
  }
});
