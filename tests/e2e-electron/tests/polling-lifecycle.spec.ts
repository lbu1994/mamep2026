import {
  _electron,
  expect,
  test,
  type ElectronApplication,
} from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createPollingPeer,
  startTcpPolling,
} from "@mamep2026/e2e-fixtures/polling-lifecycle";

test("TCP polling continues while minimized and releases the connection on close", async () => {
  const info = test.info();
  const peer = await createPollingPeer();
  const userData = await mkdtemp(path.join(tmpdir(), "mamep-polling-"));
  const phases: Array<{
    name: string;
    completed: number;
    time: string;
    state?: unknown;
  }> = [];
  const mark = (name: string, state?: unknown) =>
    phases.push({
      name,
      completed: peer.completed,
      time: new Date().toISOString(),
      state,
    });
  let app: ElectronApplication | undefined;
  try {
    const env: Record<string, string> = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      ),
      MAMEP_USER_DATA_DIR: userData,
    };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({
      executablePath: createRequire(import.meta.url)("electron"),
      args: ["tests/e2e-electron/polling-launcher.cjs"],
      cwd: path.resolve(import.meta.dirname, "../../.."),
      env,
    });
    const page = await app.firstWindow();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    expect(
      await app.evaluate(({ app: host }) =>
        [
          "disable-background-timer-throttling",
          "disable-backgrounding-occluded-windows",
          "disable-renderer-backgrounding",
        ].some((name) => host.commandLine.hasSwitch(name)),
      ),
    ).toBe(false);
    await startTcpPolling(page, peer.port);
    await peer.expectCycles();
    mark("foreground");
    const window = await app.browserWindow(page);
    await window.evaluate((target) => target.minimize());
    await expect
      .poll(() => window.evaluate((target) => target.isMinimized()))
      .toBe(true);
    await expect
      .poll(() => window.evaluate((target) => target.isFocused()))
      .toBe(false);
    // Native window state is the background oracle; CDP visibility is diagnostic only.
    mark("minimized", {
      minimized: await window.evaluate((target) => target.isMinimized()),
      focused: await window.evaluate((target) => target.isFocused()),
      visibilityState: await page.evaluate(() => document.visibilityState),
    });
    peer.setDelay(200);
    await peer.expectCycles();
    mark("background-slow-responses");
    await window.evaluate((target) => {
      target.restore();
      target.focus();
    });
    await expect
      .poll(() => window.evaluate((target) => target.isMinimized()))
      .toBe(false);
    await peer.expectCycles();
    peer.setDelay(20);
    await peer.expectCycles();
    mark("restored");
    await app.close();
    app = undefined;
    await expect.poll(() => peer.connections).toBe(0);
    await peer.expectQuiet();
    peer.assertSerial();
    mark("closed");
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        await peer.attach(info, phases);
      } finally {
        await peer.close();
        await rm(userData, { recursive: true, force: true });
      }
    }
  }
});
