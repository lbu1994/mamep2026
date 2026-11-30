import { expect, test } from "@playwright/test";
import {
  createPollingPeer,
  startTcpPolling,
} from "@mamep2026/e2e-fixtures/polling-lifecycle";
import { openAppSession, type AppSession } from "../helpers/app";
import { adb, APP_ID, launchApp, reverseTcp } from "../helpers/adb";

test("Activity background pauses TCP polling and foreground resumes without queued sends", async () => {
  const info = test.info();
  const peer = await createPollingPeer();
  const phases: Array<{ name: string; completed: number; activity: string }> =
    [];
  let session: AppSession | undefined;
  const resumedActivity = () =>
    adb(["shell", "dumpsys", "activity", "activities"])
      .split(/\r?\n/)
      .filter((line) =>
        /^\s*(?:mResumedActivity:|topResumedActivity=|ResumedActivity:)/.test(
          line,
        ),
      )
      .join("\n");
  const mark = (name: string) =>
    phases.push({
      name,
      completed: peer.completed,
      activity: resumedActivity(),
    });
  try {
    session = await openAppSession();
    reverseTcp(peer.port);
    const page = session.page;
    await expect.poll(resumedActivity).toContain(APP_ID);
    await startTcpPolling(page, peer.port);
    await peer.expectCycles();
    mark("foreground");
    peer.setDelay(200);
    await peer.expectCycles();
    adb(["shell", "input", "keyevent", "KEYCODE_HOME"]);
    await expect.poll(resumedActivity).not.toBe("");
    await expect.poll(resumedActivity).not.toContain(APP_ID);
    mark("background");
    await peer.expectQuiet();
    mark("background-quiet");
    launchApp();
    await expect.poll(resumedActivity).toContain(APP_ID);
    await peer.expectCycles();
    peer.setDelay(20);
    await peer.expectCycles();
    mark("resumed");
    await expect(
      page.getByRole("switch", { name: /^Poll row/ }).first(),
    ).toBeChecked();
    await page.getByRole("button", { name: "Online · Disconnect" }).click();
    await expect.poll(() => peer.connections).toBe(0);
    await peer.expectQuiet();
    peer.assertSerial();
    expect(session.consoleErrors).toEqual([]);
    mark("disconnected");
  } finally {
    try {
      await session?.close();
    } finally {
      try {
        await peer.attach(info, phases);
      } finally {
        await peer.close();
      }
    }
  }
});
