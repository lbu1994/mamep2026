import { it, expect, vi } from "vitest";
import { createEmptyWorkspace, RegisterAddress } from "@mamep2026/domain";
import { makeHost } from "../../../test/make-app-host";
import { useAppStore } from "../../../state/app-store";
import { newWindow, editProfile } from "./registry";
import { Capture } from "./capture";
import { resolveProtection, useProtection, saveProtectedTraces } from "./protection";

function setup() {
  const { host } = makeHost();
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0],
    row = sheet?.rows[0],
    address = RegisterAddress.create(10);
  if (!row || !sheet || !address.ok) throw Error("Missing fixture");
  row.addressValue = address.value;
  row.addressDraft = "10";
  const { sheetId } = sheet;
  useAppStore.setState({
    workspace,
    host,
    connectionState: "connected",
    undoStack: [],
    redoStack: [],
    commLog: [],
  });
  newWindow(sheetId);
  const current = () => useAppStore.getState().workspace.sheets.find((s) => s.sheetId === sheetId);
  const profile = current()?.traceProfiles?.[0];
  if (!profile) throw Error("Missing profile");
  const capture = new Capture(profile.id, sheetId, profile);
  const release = capture.mount();
  expect(capture.add([row])).toBe(true);
  return { release, host, capture, sheetId, current };
}
it("resumes only interrupted sessions with the original connection", () => {
  const { capture, host, release, sheetId } = setup();
  try {
    capture.play();
    expect(capture.active).toBe(true);
    useAppStore.getState().closeSheet(sheetId);
    expect(capture.active).toBe(true);
    useAppStore.setState({ connectionState: "interrupted" });
    expect(capture.status).toBe("waiting");
    useAppStore.setState({ connectionState: "connected" });
    expect(host.traceStart).toHaveBeenCalledTimes(2);
    useAppStore.setState({ connectionState: "disconnecting" });
    useAppStore.setState({ connectionState: "connected" });
    expect(capture.status).toBe("paused");
    capture.play();
    useAppStore.setState({ connectionState: "interrupted" });
    vi.mocked(host.getCommProperties).mockReturnValue({ ...host.getCommProperties(), portLabel: "another" });
    useAppStore.setState({ connectionState: "connected" });
    expect(capture.status).toBe("paused");
    expect(capture.error).toBe("changed");
    expect(host.traceStart).toHaveBeenCalledTimes(3);
  } finally {
    release();
  }
});
it("cancels deletion without losing readings and restores only configuration on undo", () => {
  const { capture, sheetId, current, release } = setup();
  try {
    capture.play();
    capture.history.append(
      { elapsed: 0, timestamp: 100, duration: 1, gap: false, cells: new Map() },
      capture.config,
    );
    useAppStore.getState().deleteSheet(sheetId);
    expect(useProtection.getState().prompt?.affected).toContain(capture);
    expect(capture.status).toBe("paused");
    saveProtectedTraces();
    expect(useProtection.getState().saving).toBe(capture);
    saveProtectedTraces(false);
    expect(capture.active).toBe(true);
    expect(capture.history.length).toBe(1);
    useAppStore.getState().deleteSheet(sheetId);
    resolveProtection(true);
    expect(current()).toBeUndefined();
  } finally {
    release();
  }
  useAppStore.getState().undo();
  const profile = current()?.traceProfiles?.[0];
  if (!profile) throw Error("Failed to restore profile");
  const restored = new Capture(profile.id, sheetId, profile);
  expect(restored.status).toBe("stopped");
  expect(restored.history.length).toBe(0);
  expect(restored.channels).toEqual(capture.channels);
  editProfile(profile.id, { name: "Updated" });
  useAppStore.getState().redo();
  useAppStore.getState().undo();
  expect(current()?.traceProfiles?.[0]?.name).toBe("Updated");
});
it("filters only the selected Trace in the main log", () => {
  const { capture, release } = setup();
  try {
    const entry = {
      seq: 1,
      timestamp: 10,
      bytesHex: "01",
      direction: "response" as const,
      protocol: "rtu",
      slaveAddress: 1,
      functionCode: 3,
      userAddress: 10,
      sentAddress: 10,
      quantity: 1,
      attempt: 1,
      status: "success" as const,
      errorCode: null,
      exceptionCode: null,
      durationMs: 3,
      source: "trace",
      traceId: capture.id,
    };
    const { appendCommLog } = useAppStore.getState();
    appendCommLog(entry);
    expect(useAppStore.getState().commLog).toHaveLength(0);
    appendCommLog({ ...entry, status: "failure" });
    expect(useAppStore.getState().commLog[0]?.traceName).toBe("Trace 1");
    editProfile(capture.id, { log: "off" });
    appendCommLog({ ...entry, status: "failure" });
    appendCommLog({ ...entry, source: "manual-read" });
    editProfile(capture.id, { log: "all" });
    appendCommLog(entry);
    expect(useAppStore.getState().commLog.map((e) => e.source)).toEqual(["trace", "manual-read", "trace"]);
  } finally {
    release();
  }
});

it("protects overlapping snapshots on pause and refuses excess capture reservations", async () => {
  const { capture: c, release } = setup();
  try {
    c.play();
    const trigger = c.trigger;
    const rule = {
      mode: "repeat",
      logic: "all",
      unit: "points",
      range: "points",
      sustain: 1,
      before: 6,
      after: 3,
      hysteresis: 0,
      holdoff: 0,
      rules: [{ channel: c.channels[0]?.id ?? "", op: "gt", low: 100, high: 200 }],
    } as const;
    const config = { ...rule, rules: [...rule.rules] };
    expect(await trigger.arm({ ...config, before: c.config.limit }, true)).toBe(false);
    expect(await trigger.arm(config, true)).toBe(true);
    expect(trigger.canForce).toBe(false);
    function push(no: number) {
      c.history.append(
        { elapsed: no * 100, timestamp: 1000 + no * 100, duration: 1, gap: false, cells: new Map() },
        c.config,
      );
      const row = c.history.last;
      if (!row) throw Error("Missing frame");
      trigger.push(row);
    }
    push(1);
    c.freeze();
    trigger.force();
    push(2);
    trigger.force();
    push(3);
    c.pause();
    expect(trigger.shots.map((s) => s.info)).toMatchObject([
      { short: true, partial: true, first: 1, last: 3, a: { no: 2 } },
      { short: true, partial: true, first: 1, last: 3, a: { no: 1 } },
    ]);
    expect(trigger.shots[0]?.rows[1]).toBe(trigger.shots[1]?.rows[1]);
    expect(c.history.view).toHaveLength(1);
    expect(trigger.dirty).toBe(true);
    trigger.disarm();
    c.play();
    expect(await trigger.arm({ ...config, after: 0 }, true)).toBe(true);
    const first = trigger.shots[1];
    for (let count = 0; count < 99; count++) trigger.force();
    expect(trigger.shots).toHaveLength(100);
    expect(trigger.rejected).toBe(1);
    expect(trigger.shots.at(-1)).toBe(first);
    expect(trigger.error).toBe("budget");
  } finally {
    release();
  }
});

it("keeps all real timestamps within the requested pre-trigger time and extends through confirmation", async () => {
  const { capture: c, release } = setup();
  try {
    c.play();
    function push(elapsed: number) {
      c.history.append(
        { elapsed, timestamp: 1000 + elapsed, duration: 1, gap: false, cells: new Map() },
        c.config,
      );
      const row = c.history.last;
      if (!row) throw Error("Missing frame");
      c.trigger.push(row);
    }
    for (const time of [0, 10, 20, 30, 40]) push(time);
    expect(
      await c.trigger.arm(
        {
          mode: "once",
          logic: "all",
          unit: "ms",
          range: "ms",
          sustain: 30,
          before: 40,
          after: 10,
          hysteresis: 0,
          holdoff: 0,
          rules: [{ channel: c.channels[0]?.id ?? "", op: "missing", low: 0, high: 0 }],
        },
        true,
      ),
    ).toBe(true);
    for (const time of [50, 61, 73, 81]) push(time);
    expect(c.trigger.shots[0]?.rows.map((row) => row.elapsed)).toEqual([10, 20, 30, 40, 50, 61, 73, 81]);
    expect(c.trigger.shots[0]?.info).toMatchObject({
      a: { no: 6 },
      b: { no: 9 },
      short: false,
      partial: false,
    });
    expect(c.status).toBe("stopped");
  } finally {
    release();
  }
});
