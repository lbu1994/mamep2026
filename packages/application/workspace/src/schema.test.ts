import { describe, expect, it } from "vitest";
import {
  createEmptyWorkspace,
  createDefaultTcpProfile,
  createRegisterSheet,
  RawRegisterValue,
  RegisterAddress,
} from "@mamep2026/domain";
import {
  parseWorkspace,
  parseWorkspaceData,
  serializeWorkspace,
  serializeWorkspaceSnapshot,
  workspaceSchema,
} from "./schema";
import { hydrateWorkspaceData } from "./hydrate-workspace";
import { mutate, firstRtuProfile } from "./schema.test-utils";

it("round-trips the exported row, table configuration and layout without losing fields", () => {
  const workspace = createEmptyWorkspace();
  workspace.name = "Roundtrip";
  const sheet = workspace.sheets[0];
  const row = sheet?.rows[0];
  if (sheet === undefined || row === undefined) throw new Error("Missing fixture row.");
  const address = RegisterAddress.create(100);
  const raw = RawRegisterValue.create(42);
  if (!address.ok || !raw.ok) throw new Error("Invalid fixture values.");
  Object.assign(sheet, {
    registerRadix: "hex",
    columnWidths: { name: 160 },
    columnOrder: ["name", "address", "data"],
    slaveAddress: 7,
    writeVerify: { mode: "immediate", delayMs: null },
  });
  Object.assign(row, {
    name: "Speed",
    comment: "RPM",
    addressDraft: "0064",
    addressValue: address.value,
    dataType: "unsigned",
    cellText: "42",
    registerValues: [raw.value],
  });
  sheet.rows = [row];
  workspace.notes = "Roundtrip notes";
  const result = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.technicalMessage);
  expect(result.value.name).toBe("Roundtrip");
  expect(result.value.notes).toBe("Roundtrip notes");
  expect(result.value.sheets[0]).toEqual(sheet);
  expect(result.value.panelLayout).toEqual(workspace.panelLayout);
  expect(result.value.preferences).toEqual(workspace.preferences);
  expect(serializeWorkspace(result.value)).toBe(serializeWorkspace(workspace));
});

it("round-trips a plugin address layout with defaultDataType", () => {
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  if (sheet === undefined) throw new Error("Missing fixture sheet.");
  sheet.type = "plugin:registers";
  sheet.addressLayout = {
    bits: 16,
    stride: 1,
    defaultDataType: "unsigned",
  };
  const result = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.technicalMessage);
  expect(result.value.sheets[0]?.addressLayout).toEqual({
    bits: 16,
    stride: 1,
    defaultDataType: "unsigned",
  });
});

it("round-trips optional TCP codec and transform parameters without changing legacy defaults", () => {
  const workspace = createEmptyWorkspace();
  const profile = {
    ...createDefaultTcpProfile(),
    host: "127.0.0.1",
    codecId: "vendor-tcp",
  };
  workspace.connectionProfiles.push(profile);
  const sheet = workspace.sheets[0];
  if (sheet === undefined) throw new Error("missing default sheet");
  sheet.addressTransform = {
    transformId: "offset",
    enabled: true,
    parameters: { offset: 5, bank: "A", active: true },
  };
  const result = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.connectionProfiles.at(-1)).toEqual(profile);
    expect(result.value.sheets[0]?.addressTransform).toEqual(sheet.addressTransform);
  }
});

describe("sheet name counter persistence", () => {
  it("round-trips counters including types with no remaining sheets", () => {
    const workspace = createEmptyWorkspace();
    workspace.sheetNameCounters = {
      "holding-register": 24,
      coil: 8,
      "vendor:table": 5,
    };
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheetNameCounters).toEqual(workspace.sheetNameCounters);
  });

  it("accepts older workspaces without counters and preserves their names", () => {
    const workspace = createEmptyWorkspace("Sheet 7");
    delete workspace.sheetNameCounters;
    const parsed = parseWorkspace(workspace);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheetNameCounters).toEqual({});
    expect(parsed.value.sheets[0]?.name).toBe("Sheet 7");
  });

  it.each([0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1, "2"])(
    "rejects invalid next numbers: %s",
    (counter) => {
      expect(
        workspaceSchema.safeParse({
          ...createEmptyWorkspace(),
          sheetNameCounters: { coil: counter },
        }).success,
      ).toBe(false);
    },
  );
});

describe("connection profile persistence", () => {
  it("persists port parameters and non-port settings across a round-trip", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const profile = firstRtuProfile(w.connectionProfiles);
      // 端口连接参数（持久化）
      profile.baudRate = 115200;
      profile.dataBits = 7;
      profile.stopBits = 2;
      profile.parity = "even";
      profile.flowControl = "rts-cts";
      profile.recentPortHint = "COM10";
      // 非端口连接参数（持久化）
      profile.requestTimeoutMs = 2000;
      profile.retryCount = 3;
      // 从站地址为表级字段（持久化）
      const sheet = w.sheets[0];
      if (sheet !== undefined) sheet.slaveAddress = 5;
    });

    const serialized = serializeWorkspace(workspace);
    // 端口参数进入持久化形态。
    expect(serialized).toContain("baudRate");
    expect(serialized).toContain("recentPortHint");

    const parsed = parseWorkspace(JSON.parse(serialized));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const profile = firstRtuProfile(parsed.value.connectionProfiles);
    // 端口参数恢复。
    expect(profile.baudRate).toBe(115200);
    expect(profile.dataBits).toBe(7);
    expect(profile.stopBits).toBe(2);
    expect(profile.parity).toBe("even");
    expect(profile.flowControl).toBe("rts-cts");
    expect(profile.recentPortHint).toBe("COM10");
    // 非端口参数恢复。
    expect(profile.requestTimeoutMs).toBe(2000);
    expect(profile.retryCount).toBe(3);
    // 每表独立从站地址恢复。
    expect(parsed.value.sheets[0]?.slaveAddress).toBe(5);
  });

  it("parses profiles written without port fields by backfilling defaults", () => {
    // 模拟「端口参数未持久化」期间写入的数据（profile 只含非端口字段）。
    const workspace = createEmptyWorkspace();
    const legacy = JSON.parse(serializeWorkspace(workspace));
    const storedProfile = legacy.connectionProfiles[0] as Record<string, unknown>;
    for (const key of [
      "baudRate",
      "dataBits",
      "stopBits",
      "parity",
      "flowControl",
      "recentPortHint",
    ]) {
      delete storedProfile[key];
    }

    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const restored = firstRtuProfile(parsed.value.connectionProfiles);
    // 端口字段回填默认值；非端口字段保留。
    expect(restored.baudRate).toBe(9600);
    expect(restored.dataBits).toBe(8);
    expect(restored.stopBits).toBe(1);
    expect(restored.parity).toBe("none");
    expect(restored.flowControl).toBe("off");
    expect(restored.recentPortHint).toBeNull();
    // 从站地址已迁移为表级字段：profile 不再含该字段。
    expect("slaveAddress" in restored).toBe(false);
  });

  it("parses legacy persisted profiles (round-trip shape unchanged)", () => {
    const legacy = JSON.parse(serializeWorkspace(createEmptyWorkspace()));
    // 旧数据即完整 profile（含端口字段），直接可解析。
    legacy.connectionProfiles[0] = {
      ...legacy.connectionProfiles[0],
      baudRate: 57600,
      dataBits: 7,
      stopBits: 2,
      parity: "odd",
      flowControl: "rts-cts",
      recentPortHint: "COM10",
      // 旧全局 profile 中的 slaveAddress：解析时被剥离（不再持久化）。
      slaveAddress: 9,
      requestTimeoutMs: 3000,
      retryCount: 4,
      addressAdjust: "on",
    };
    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const profile = firstRtuProfile(parsed.value.connectionProfiles);
    // 端口字段与非端口字段均从旧数据恢复。
    expect(profile.baudRate).toBe(57600);
    expect(profile.parity).toBe("odd");
    expect(profile.recentPortHint).toBe("COM10");
    expect(profile.requestTimeoutMs).toBe(3000);
    // 旧 profile 中的 slaveAddress 被剥离，不再进入领域对象。
    expect("slaveAddress" in profile).toBe(false);
    // 旧全局 addressAdjust 已移出核心：解析时被剥离，不再进入领域对象。
    expect("addressAdjust" in profile).toBe(false);
    // 从站地址以表级默认 1 回退（sheet 缺省补默认）。
    expect(parsed.value.sheets[0]?.slaveAddress).toBe(1);
  });

  it("persists per-sheet slave address and backfills default 1 for legacy sheets", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const sheet = w.sheets[0];
      if (sheet !== undefined) sheet.slaveAddress = 42;
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.slaveAddress).toBe(42);

    // 老数据缺省：无 slaveAddress 字段时补默认 1，无需迁移。
    const legacy = JSON.parse(serializeWorkspace(workspace));
    delete legacy.sheets[0].slaveAddress;
    const parsedLegacy = parseWorkspace(legacy);
    expect(parsedLegacy.ok).toBe(true);
    if (!parsedLegacy.ok) return;
    expect(parsedLegacy.value.sheets[0]?.slaveAddress).toBe(1);
  });
});

describe("preferences language persistence", () => {
  it("persists the selected interface language across a round-trip", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      w.preferences.language = "zh-CN";
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.preferences.language).toBe("zh-CN");
  });

  it("defaults language to en-US for legacy data without the field", () => {
    const legacy = JSON.parse(serializeWorkspace(createEmptyWorkspace()));
    delete legacy.preferences.language;
    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.preferences.language).toBe("en-US");
  });
});

describe("session-only TM and WP selections", () => {
  it("saves disabled flags for every sheet without changing the active session", () => {
    const workspace = createEmptyWorkspace();
    const closedSheet = createRegisterSheet("Closed sheet", 1);
    closedSheet.open = false;
    workspace.sheets.push(closedSheet);
    for (const sheet of workspace.sheets) {
      for (const [rowIndex, row] of sheet.rows.entries()) {
        row.pollingEnabled = rowIndex % 2 === 0;
      }
    }
    const before = structuredClone(workspace);
    const snapshot = serializeWorkspaceSnapshot(workspace);
    expect(snapshot.ok).toBe(true);
    if (!snapshot.ok) return;
    const expected = structuredClone(snapshot.value.data);
    for (const sheet of expected.sheets) {
      for (const row of sheet.rows) {
        row.pollingEnabled = false;
      }
    }
    expect(snapshot.value.data).toEqual(expected);
    expect(JSON.parse(snapshot.value.serialized)).toEqual(expected);
    expect(workspace).toEqual(before);
  });

  it.each(["direct", "worker"])("clears legacy selections through the %s restore path", (path) => {
    const workspace = createEmptyWorkspace();
    const closedSheet = createRegisterSheet("Closed sheet", 1);
    closedSheet.open = false;
    workspace.sheets.push(closedSheet);
    const legacy = workspaceSchema.parse(JSON.parse(serializeWorkspace(workspace)));
    for (const sheet of legacy.sheets) {
      for (const row of sheet.rows) {
        row.pollingEnabled = true;
      }
    }
    const before = structuredClone(legacy);
    const parsed = parseWorkspaceData(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // Use the same validation and hydration sequence as the parse Worker.
    const restored =
      path === "direct"
        ? parseWorkspace(legacy)
        : { ok: true, value: hydrateWorkspaceData(parsed.value) };
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.value).toEqual(workspace);
    expect(legacy).toEqual(before);
  });
});

it("round-trips the text size and rejects unsupported values", () => {
  const workspace = createEmptyWorkspace();
  expect(parseWorkspace(workspace).ok).toBe(true);
  workspace.preferences.textSize = "large";
  const restored = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
  expect(restored.ok && restored.value.preferences.textSize).toBe("large");
  expect(parseWorkspace({
    ...workspace,
    preferences: { ...workspace.preferences, textSize: "giant" },
  }).ok).toBe(false);
});
