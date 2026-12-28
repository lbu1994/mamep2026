import { afterEach, expect, it, vi } from "vitest";
import { createEmptyRow, createEmptyWorkspace, ok, RegisterAddress } from "@mamep2026/domain";
import { createDataTypeResolver } from "@mamep2026/data-conversion";
import { useAppStore } from "../../state/app-store";
import { makeHost } from "../../test/make-app-host";
import { addTraceRows } from "./add-rows";
import { Capture } from "./studio/capture";
import { closeWindow, editProfile, newWindow } from "./studio/registry";
import { traceBudget } from "./studio/trigger/session";

const initial = useAppStore.getState();
afterEach(() => {
  useAppStore.setState(initial);
  vi.useRealTimers();
});
function setup(count = 3) {
  const { host } = makeHost();
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  const address = RegisterAddress.create(12);
  if (!sheet || !address.ok) throw Error("missing fixture");
  const { sheetId } = sheet;
  const rows = Array.from({ length: count }, (_, i) => ({
    ...createEmptyRow(),
    name: "R" + i,
    addressValue: address.value,
    addressDraft: "12",
  }));
  sheet.rows = rows;
  useAppStore.setState({
    host,
    workspace,
    activeSheetId: sheetId,
    connectionState: "disconnected",
  });
  const select = (from = 0, to = count) => ({
    workspaceId: workspace.workspaceId,
    sheetId,
    ids: new Set(
      rows
        .slice(from, to)
        .reverse()
        .map((r) => r.rowId),
    ),
  });
  const profiles = () => useAppStore.getState().workspace.sheets[0]?.traceProfiles ?? [];
  function profile() {
    const current = profiles()[0];
    if (!current) throw Error("missing profile");
    return current;
  }
  function mount() {
    const capture = new Capture(profile().id, sheetId, profile());
    return { capture, release: capture.mount() };
  }
  return { host, sheetId, rows, select, profiles, profile, mount };
}

it("keeps sheet order for equal addresses and skips invalid and duplicate sources without starting", async () => {
  const { rows, select, profile, mount, host } = setup(5);
  const missing = rows[3],
    string = rows[4];
  if (!missing || !string) throw Error("missing rows");
  Object.assign(missing, { addressValue: null });
  string.dataType = "string";
  expect(await addTraceRows(select(0, 1), null, "Trace")).toMatchObject({
    added: 1,
  });
  const { capture, release } = mount();
  try {
    expect(await addTraceRows(select(), profile(), "Trace")).toMatchObject({
      added: 2,
      invalid: 2,
      duplicates: 1,
    });
    expect(profile().channels.map((c) => c.name)).toEqual(["R0", "R1", "R2"]);
    expect(profile().channels).toEqual(capture.channels);
    expect(await addTraceRows(select(), profile(), "Trace")).toMatchObject({
      error: "trace.alreadyAdded",
    });
    expect(host.traceStart).not.toHaveBeenCalled();
    expect(capture.status).toBe("stopped");
  } finally {
    release();
  }
});

it("rejects overflow atomically, enforces trigger lock and accepts exactly 32 channels", async () => {
  const { sheetId, select, profile, mount, profiles } = setup(33);
  expect(await addTraceRows(select(), null, "Trace")).toMatchObject({
    error: "trace.insufficient",
    free: 32,
    needed: 33,
  });
  expect(profiles()).toHaveLength(0);
  newWindow(sheetId);
  const { capture, release } = mount();
  try {
    capture.trigger.opening = true;
    expect(await addTraceRows(select(0, 1), profile(), "Trace")).toMatchObject({
      error: "trace.triggerLocked",
    });
    capture.trigger.opening = false;
    expect(await addTraceRows(select(0, 31), profile(), "Trace")).toMatchObject({ added: 31 });
    expect(await addTraceRows(select(), profile(), "Trace")).toMatchObject({
      error: "trace.insufficient",
      free: 1,
      needed: 2,
    });
    expect(capture.channels).toHaveLength(31);
    expect(await addTraceRows(select(0, 32), profile(), "Trace")).toMatchObject({ error: "trace.budget" });
    expect(capture.channels).toHaveLength(31);
    expect(capture.configure({ ...capture.config, limit: 1000 })).toBe(true);
    expect(await addTraceRows(select(0, 32), profile(), "Trace")).toMatchObject({ added: 1 });
    expect(await addTraceRows(select(), profile(), "Trace")).toMatchObject({
      error: "trace.fullChannels",
    });
  } finally {
    release();
  }
});

it("leaves a closed configuration untouched if its memory reservation fails", async () => {
  const { sheetId, select, profile } = setup();
  newWindow(sheetId);
  editProfile(profile().id, {
    open: false,
    config: { ...profile().config, limit: 10000000 },
  });
  const before = profile(),
    bytes = traceBudget.total;
  expect(await addTraceRows(select(), before, "Trace")).toMatchObject({
    error: "trace.budget",
  });
  expect(profile()).toBe(before);
  expect(traceBudget.total).toBe(bytes);
});

it("checks window and saved configuration limits independently", async () => {
  const { sheetId, select, profile, profiles } = setup();
  for (let i = 0; i < 8; i++) newWindow(sheetId);
  expect(await addTraceRows(select(), null, "Trace")).toMatchObject({
    error: "trace.windowLimit",
  });
  for (const p of profiles()) closeWindow(p.id);
  for (let i = 8; i < 128; i++) {
    newWindow(sheetId);
    const p = profiles().at(-1);
    if (p) closeWindow(p.id);
  }
  expect(await addTraceRows(select(), null, "Trace")).toMatchObject({
    error: "trace.profileLimit",
  });
  expect(await addTraceRows(select(), profile(), "Trace")).toMatchObject({
    added: 3,
  });
  expect(profile().open).toBe(true);
  closeWindow(profile().id);
});

it("validates plugin types using the active resolver and refuses stale selections", async () => {
  const { select, rows, profiles } = setup(1);
  const row = rows[0];
  if (!row) throw Error("missing row");
  const selection = select();
  row.dataType = "example:word";
  expect(await addTraceRows(selection, null, "Trace")).toMatchObject({
    error: "trace.unsupportedRows",
  });
  const resolver = createDataTypeResolver();
  resolver.register(row.dataType, {
    unitCount: 1,
    parse: () => ok({ units: [1] }),
    format: () => "word",
  });
  useAppStore.setState({ dataTypeResolver: resolver });
  expect(await addTraceRows(selection, null, "Trace")).toMatchObject({
    added: 1,
  });
  expect(profiles()[0]?.channels[0]?.type).toBe(row.dataType);
  rows.pop();
  expect(await addTraceRows(selection, null, "Trace")).toMatchObject({
    error: "trace.changed",
  });
});

it("waits for the existing capture and cancels on close, sheet change or timeout", async () => {
  vi.useFakeTimers();
  const { sheetId, select, profile, mount } = setup();
  newWindow(sheetId);
  const pending = addTraceRows(select(0, 1), profile(), "Trace");
  const { capture, release } = mount();
  try {
    expect(await pending).toMatchObject({ added: 1 });
    expect(capture.channels).toHaveLength(1);
  } finally {
    release();
  }
  const switched = addTraceRows(select(), profile(), "Trace");
  useAppStore.setState({ activeSheetId: createEmptyWorkspace().activeSheetId });
  expect(await switched).toMatchObject({ error: "trace.changed" });
  useAppStore.setState({ activeSheetId: sheetId });
  const late = addTraceRows(select(), profile(), "Trace");
  await vi.advanceTimersByTimeAsync(10000);
  expect(await late).toMatchObject({ error: "trace.changed" });
  const closed = addTraceRows(select(), profile(), "Trace");
  closeWindow(profile().id);
  expect(await closed).toMatchObject({ error: "trace.changed" });
  expect(profile().channels).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});
