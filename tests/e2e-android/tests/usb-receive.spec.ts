import { expect, test, type TestInfo } from "@playwright/test";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { setTimeout as observeFor } from "node:timers/promises";
import { adb, APP_ID } from "../helpers/adb";
import {
  clickConnect,
  connectionModal,
  openAppSession,
  openSerialPortDropdown,
  readRow,
  selectRtuProtocol,
  setRowAddress,
  type AppSession,
} from "../helpers/app";
import {
  captureUsb,
  installUsbReceiveProbe,
  type UsbCapture,
  type UsbReceiveProbe,
} from "../helpers/usb-receive-probe";
import {
  receivePattern,
  UsbSerialPeer,
  usbReceiveSettings,
} from "../helpers/usb-serial-peer";

// These are observation windows, not substitutes for request completion or polling assertions.
const QUIET_OBSERVATION_MS = 500;
const MAX_NATIVE_CHUNK_BYTES = 4096;
const SEEDS = {
  sustained: 0x13b8a12f,
  closing: 0x9e3779b9,
  reopened: 0x71ca2853,
};

let session: AppSession | undefined;
let probe: UsbReceiveProbe | undefined;
let peer: UsbSerialPeer | undefined;
let evidence: Record<string, unknown> = {};
let phase = "preparation";
let capturePaths: string[] = [];

function memorySample(label: string) {
  const raw = adb(["shell", "dumpsys", "meminfo", APP_ID]);
  const match =
    /TOTAL PSS:\s*(\d+)/.exec(raw) ?? /^\s*TOTAL\s+(\d+)/m.exec(raw);
  return {
    label,
    hostTime: new Date().toISOString(),
    totalPssKiB: match ? Number(match[1]) : null,
    raw,
  };
}

async function retainCapture(
  testInfo: TestInfo,
  name: string,
  expected: Buffer,
  actual: UsbCapture,
) {
  const { data, ...stats } = actual;
  const received = Buffer.from(data, "base64");
  for (const [suffix, data] of [
    ["sent", expected],
    ["received", received],
  ] as const) {
    const file = testInfo.outputPath(`${name}-${suffix}.bin`);
    await writeFile(file, data);
    capturePaths.push(file);
  }
  evidence[name] = {
    ...stats,
    expectedBytes: expected.length,
    expectedSha256: createHash("sha256").update(expected).digest("hex"),
    receivedSha256: createHash("sha256").update(received).digest("hex"),
    identical: received.equals(expected),
  };
  return received;
}

function assertCapture(actual: UsbCapture, expected: Buffer, received: Buffer) {
  expect(
    actual.overflow,
    "Capture capacity exceeded; this run is not valid evidence.",
  ).toBe(false);
  expect(actual.invalidPayloads).toBe(0);
  expect(actual.errors).toEqual([]);
  expect(actual.closedCount).toBe(0);
  expect(actual.largestChunk).toBeLessThanOrEqual(MAX_NATIVE_CHUNK_BYTES);
  expect(actual.byteCount).toBe(expected.length);
  expect(
    received.equals(expected),
    "Received bytes differ; inspect sent/received artifacts.",
  ).toBe(true);
}

test.afterEach(async ({ playwright: _playwright }, testInfo) => {
  // Each cleanup is independent. Keep failure evidence even when the test timed out.
  const cleanup: Record<string, unknown> = {};
  const cleanupErrors: string[] = [];
  if (peer) {
    evidence.peerRequests = peer.requests;
    evidence.peerResponses = peer.responses;
    evidence.peerErrors = peer.errors;
    try {
      cleanup.peer = await peer.close();
    } catch (error) {
      cleanupErrors.push(`PC port: ${String(error)}`);
    }
  }
  if (probe) {
    try {
      const last = await captureUsb(probe);
      evidence.finalProbe = last;
    } catch (error) {
      cleanup.probeSnapshotError = String(error);
    }
    try {
      cleanup.probe = await probe.evaluate((receiver) => receiver.dispose());
    } catch (error) {
      cleanupErrors.push(`Native probe: ${String(error)}`);
    }
    await probe
      .dispose()
      .catch((error: unknown) =>
        cleanupErrors.push(`Probe handle: ${String(error)}`),
      );
  }
  if (session) {
    evidence.consoleErrors = session.consoleErrors;
    try {
      await session.close();
      cleanup.appSessionClosed = true;
    } catch (error) {
      cleanupErrors.push(`App session: ${String(error)}`);
    }
  }
  evidence.phase = phase;
  evidence.testStatus = cleanupErrors.length > 0 ? "failed" : testInfo.status;
  evidence.cleanup = { ...cleanup, errors: cleanupErrors };
  const reportPath = testInfo.outputPath("usb-receive-evidence.json");
  await writeFile(reportPath, JSON.stringify(evidence, null, 2));
  await testInfo.attach("usb-receive-evidence", {
    path: reportPath,
    contentType: "application/json",
  });
  for (const file of capturePaths) {
    await testInfo.attach(file.split(/[\\/]/).pop() ?? "capture", {
      path: file,
      contentType: "application/octet-stream",
    });
  }
  expect(
    cleanupErrors,
    "Cleanup failed; see usb-receive-evidence.json.",
  ).toEqual([]);
});

test("USB receive: sustained bytes, active close, reconnect, RTU read and memory evidence", async ({
  playwright: _playwright,
}, testInfo) => {
  const settings = usbReceiveSettings();
  test.setTimeout(settings.durationSeconds * 1000 + 180_000);
  evidence = {
    settings,
    seeds: SEEDS,
    scope: "Real USB and WebView; no physical unplug/replug",
    timingLimits:
      "WebView event times are not native USB input times. No cross-device one-way latency is claimed.",
    memoryLimits:
      "PSS includes the fixed capture buffers, WebView and app. Samples do not prove absence of leaks or an OOM threshold.",
  };
  capturePaths = [];
  session = await openAppSession();
  const { page } = session;
  const receiver = await installUsbReceiveProbe(
    page,
    settings.streamBytes + MAX_NATIVE_CHUNK_BYTES,
  );
  probe = receiver;
  const ports = await receiver.evaluate((target) => target.ports());
  evidence.ports = ports;
  const candidates =
    settings.deviceName === undefined
      ? ports
      : ports.filter((port) => port.deviceName === settings.deviceName);
  if (candidates.length !== 1 || candidates[0] === undefined) {
    throw new Error(
      "Select exactly one phone USB port with MAMEP_ANDROID_USB_DEVICE_NAME when multiple ports are attached.",
    );
  }
  const selected = candidates[0];
  const sender = new UsbSerialPeer(settings.peerPort, settings.baudRate);
  peer = sender;
  await sender.open();
  await receiver.evaluate(
    (target, options) => target.open(options.deviceName, options.baudRate),
    {
      deviceName: selected.deviceName,
      baudRate: settings.baudRate,
    },
  );
  evidence.environment = {
    model: adb(["shell", "getprop", "ro.product.model"]),
    android: adb(["shell", "getprop", "ro.build.version.release"]),
    appPackage: adb(["shell", "dumpsys", "package", APP_ID]),
    webview: adb(["shell", "dumpsys", "webviewupdate"]),
    userAgent: await page.evaluate(() => navigator.userAgent),
  };

  phase = "sustained-input";
  const memory = [memorySample("before")];
  evidence.memory = memory;
  await receiver.evaluate((target) => target.reset());
  const expected = receivePattern(settings.streamBytes, SEEDS.sustained);
  // Save the source before transmission, including runs that fail before capture completes.
  const sourcePath = testInfo.outputPath("sustained-source.bin");
  await writeFile(sourcePath, expected);
  capturePaths.push(sourcePath);
  const started = performance.now();
  // Reflect errors immediately so an early sender failure cannot become an unhandled rejection.
  const sending = sender
    .send(expected, settings.durationSeconds * 1000 + 10_000)
    .then(
      () => ({ error: null }),
      (error: unknown) => ({ error: String(error) }),
    );
  await expect
    .poll(() => receiver.evaluate((target) => target.stats().byteCount), {
      timeout: Math.min(4000, settings.durationSeconds * 500),
      message:
        "No delivery while input is still streaming. Check wiring, then native aggregation.",
    })
    .toBeGreaterThan(0);
  evidence.firstDeliveryObservedMs = performance.now() - started;
  // Sample twice while the single serial write is still being clocked onto the wire.
  for (const label of ["during-1", "during-2"]) {
    await observeFor((settings.durationSeconds * 1000) / 3);
    const progress = await receiver.evaluate((target) => target.stats());
    evidence[label] = progress;
    memory.push(memorySample(label));
    expect(progress.byteCount).toBeGreaterThan(0);
    expect(
      progress.byteCount,
      "The continuous input window ended before sampling.",
    ).toBeLessThan(expected.length);
  }
  expect((await sending).error, "PC transmission failed.").toBeNull();
  const drainedAt = performance.now();
  await expect
    .poll(() => receiver.evaluate((target) => target.stats().byteCount), {
      timeout: 10_000,
    })
    .toBe(expected.length);
  evidence.hostTiming = {
    drainMs: drainedAt - started,
    completeObservedMs: performance.now() - started,
    drainToCompleteObservedMs: performance.now() - drainedAt,
  };
  memory.push(memorySample("after-input"));
  const sustained = await captureUsb(receiver);
  const received = await retainCapture(
    testInfo,
    "sustained",
    expected,
    sustained,
  );
  assertCapture(sustained, expected, received);
  const firstTime = sustained.eventTimesMs[0];
  const lastTime = sustained.eventTimesMs.at(-1);
  evidence.receiveBytesPerSecond =
    firstTime !== undefined && lastTime !== undefined && lastTime > firstTime
      ? ((sustained.byteCount - (sustained.eventSizes[0] ?? 0)) * 1000) /
        (lastTime - firstTime)
      : null;

  phase = "active-close";
  await receiver.evaluate((target) => target.reset());
  const closingInput = receivePattern(
    Math.ceil((settings.baudRate / 10) * 2),
    SEEDS.closing,
  );
  const closingSend = sender.send(closingInput, 12_000).then(
    () => ({ error: null }),
    (error: unknown) => ({ error: String(error) }),
  );
  await expect
    .poll(() => receiver.evaluate((target) => target.stats().byteCount), {
      timeout: 1500,
    })
    .toBeGreaterThan(0);
  const beforeClose = await receiver.evaluate((target) => target.stats());
  expect(beforeClose.byteCount).toBeLessThan(closingInput.length);
  await receiver.evaluate((target) => target.close());
  const atClose = await receiver.evaluate((target) => target.stats());
  expect((await closingSend).error).toBeNull();
  // Already-submitted bridge events may finish after native close resolves.
  await observeFor(QUIET_OBSERVATION_MS);
  const settled = await receiver.evaluate((target) => target.stats());
  await observeFor(QUIET_OBSERVATION_MS);
  const quiet = await captureUsb(receiver);
  evidence.closeObservation = {
    beforeClose,
    atClose,
    settled,
    quietWindowMs: QUIET_OBSERVATION_MS,
  };
  await retainCapture(testInfo, "active-close", closingInput, quiet);
  expect(quiet.byteCount).toBe(settled.byteCount);
  expect(quiet.eventCount).toBe(settled.eventCount);
  expect(quiet.errors).toEqual([]);

  phase = "reconnect";
  await receiver.evaluate((target) => target.reset());
  await receiver.evaluate(
    (target, options) => target.open(options.deviceName, options.baudRate),
    {
      deviceName: selected.deviceName,
      baudRate: settings.baudRate,
    },
  );
  const reconnectInput = receivePattern(512, SEEDS.reopened);
  await sender.send(reconnectInput, 5000);
  await expect
    .poll(() => receiver.evaluate((target) => target.stats().byteCount), {
      timeout: 5000,
    })
    .toBeGreaterThanOrEqual(reconnectInput.length);
  await observeFor(QUIET_OBSERVATION_MS);
  const reopened = await captureUsb(receiver);
  const reopenedBytes = await retainCapture(
    testInfo,
    "reconnect",
    reconnectInput,
    reopened,
  );
  assertCapture(reopened, reconnectInput, reopenedBytes);
  evidence.probeCleanup = await receiver.evaluate((target) => target.dispose());
  await receiver.dispose();
  probe = undefined;

  phase = "normal-rtu-request";
  sender.enableReadResponder();
  // Normal Modbus requests enter through the UI and the production scheduler.
  await selectRtuProtocol(page);
  const dropdown = await openSerialPortDropdown(page);
  await dropdown
    .locator(".ant-select-item-option")
    .filter({ hasText: selected.label })
    .click();
  await connectionModal(page).getByLabel("Baud rate", { exact: true }).click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText(String(settings.baudRate), { exact: true })
    .click();
  await clickConnect(page);
  await expect(connectionModal(page)).toBeHidden({ timeout: 60_000 });
  const disconnect = page
    .locator(".mamep-header")
    .getByRole("button", { name: "Online · Disconnect" });
  await expect(disconnect).toBeVisible();
  await setRowAddress(page, "0");
  await readRow(page);
  await expect(page.locator('[data-register-cell="data"]').first()).toHaveText(
    "1234",
    { timeout: 15_000 },
  );
  expect(sender.requests).toContain("010300000001840a");
  expect(sender.responses).toContain("0103021234b533");
  await disconnect.click();
  await expect(disconnect).toBeHidden();
  memory.push(memorySample("after-close-and-reconnect"));
  const baseline = memory[0];
  const finalSample = memory.at(-1);
  if (
    !baseline ||
    !finalSample ||
    baseline.totalPssKiB === null ||
    finalSample.totalPssKiB === null ||
    memory.some((sample) => sample.totalPssKiB === null)
  ) {
    throw new Error(
      "Cannot parse all TOTAL PSS samples; inspect the retained meminfo output.",
    );
  }
  const growth = finalSample.totalPssKiB - baseline.totalPssKiB;
  evidence.memoryAssessment = {
    growthKiB: growth,
    budgetKiB: settings.maxPssGrowthKiB,
    verdict:
      settings.maxPssGrowthKiB === null
        ? "recorded-only"
        : growth <= settings.maxPssGrowthKiB
          ? "within-budget"
          : "over-budget",
  };
  if (settings.maxPssGrowthKiB !== null)
    expect(growth).toBeLessThanOrEqual(settings.maxPssGrowthKiB);
  expect(sender.errors).toEqual([]);
  expect(session.consoleErrors).toEqual([]);
  phase = "complete";
});
