import { describe, expect, it } from "vitest";
import { createEmptyWorkspace, DEFAULT_SIDEBAR_WIDTH, RawRegisterValue } from "@mamep2026/domain";
import { parseWorkspace, serializeWorkspace, workspaceSchema } from "./schema";
import { mutate } from "./schema.test-utils";

describe("tcp connection profile persistence", () => {
  it("round-trips a TCP profile alongside the default RTU profile", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      w.connectionProfiles = [
        {
          id: "conn-tcp" as never,
          name: "PLC",
          protocol: "tcp",
          host: "192.168.1.10",
          port: 502,
          unitId: 0,
          connectTimeoutMs: 3000,
          requestTimeoutMs: 2000,
          retryCount: 3,
          autoReconnect: false,
        },
      ];
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const profile = parsed.value.connectionProfiles[0];
    expect(profile?.protocol).toBe("tcp");
    expect(profile).toMatchObject({
      name: "PLC",
      host: "192.168.1.10",
      port: 502,
      unitId: 0,
      connectTimeoutMs: 3000,
      requestTimeoutMs: 2000,
      retryCount: 3,
      autoReconnect: false,
    });
  });

  it("backfills TCP defaults for legacy data missing extended fields", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      w.connectionProfiles = [
        {
          id: "conn-tcp" as never,
          name: "TCP",
          protocol: "tcp",
          host: "127.0.0.1",
          port: 502,
          unitId: 0,
          connectTimeoutMs: 5000,
          requestTimeoutMs: 1000,
          retryCount: 1,
          autoReconnect: false,
        },
      ];
    });
    // 模拟早期写入数据：只保留核心字段。
    const legacy = JSON.parse(serializeWorkspace(workspace));
    const profile = legacy.connectionProfiles[0];
    delete profile.unitId;
    delete profile.autoReconnect;
    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.connectionProfiles[0]).toMatchObject({
      protocol: "tcp",
      unitId: 0,
      autoReconnect: false,
    });
  });
});

describe("public exchange format（工作区导入导出，2026-08-29）", () => {
  it("exports a versioned JSON that round-trips all workspace fields", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      w.name = "My Exchange Workspace";
      w.notes = "shared with a colleague";
      const sheet = w.sheets[0];
      if (sheet === undefined) return;
      sheet.name = "Pumps";
      sheet.registerRadix = "hex";
      sheet.slaveAddress = 7;
      sheet.writeVerify = { mode: "delayed", delayMs: 200 };
      sheet.columnWidths = { name: 160 };
      sheet.columnOrder = ["no", "name"];
      sheet.open = false;
      sheet.rows = [
        {
          rowId: "row-1" as never,
          order: 0,
          name: "Speed",
          comment: "RPM",
          addressDraft: "100",
          addressValue: { value: 100 } as never,
          registerCount: 1,
          dataType: "unsigned-0.1",
          pollingEnabled: true,
          cellText: "123",
          registerValues: [{ value: 1230 }] as never,
          registers: null,
          bitComments: null,
          bitNames: null,
          createdAt: 1,
          updatedAt: 2,
        },
        {
          rowId: "row-2" as never,
          order: 1,
          name: "Range",
          comment: "",
          addressDraft: "1000-1001",
          addressValue: { value: 1000 } as never,
          registerCount: 2,
          dataType: "hex",
          pollingEnabled: false,
          cellText: "12 34",
          registerValues: [{ value: 0x12 }, { value: 0x34 }] as never,
          registers: [
            { name: "Hi", comment: "high", dataType: "unsigned" },
            { name: "Lo", comment: "low", dataType: "hex" },
          ],
          bitComments: [["carry"], null],
          bitNames: [["carry flag"], null],
          createdAt: 3,
          updatedAt: 4,
        },
      ];
      w.connectionProfiles = [
        {
          id: "conn-tcp" as never,
          name: "PLC",
          protocol: "tcp",
          host: "192.168.1.10",
          port: 502,
          unitId: 1,
          connectTimeoutMs: 3000,
          requestTimeoutMs: 2000,
          retryCount: 3,
          autoReconnect: false,
        },
      ];
    });

    const serialized = serializeWorkspace(workspace);
    // 导出文件为版本化 JSON（含 schemaVersion；TECH_DESIGN §6「版本化 JSON 更适合跨端导入导出」）。
    const raw = JSON.parse(serialized);
    expect(raw.schemaVersion).toBe(0);

    // 导入路径：parseWorkspace 校验后字段完整。
    const parsed = parseWorkspace(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const value = parsed.value;
    expect(value.name).toBe("My Exchange Workspace");
    expect(value.notes).toBe("shared with a colleague");
    const sheet = value.sheets[0];
    expect(sheet?.name).toBe("Pumps");
    expect(sheet?.registerRadix).toBe("hex");
    expect(sheet?.slaveAddress).toBe(7);
    expect(sheet?.writeVerify).toEqual({ mode: "delayed", delayMs: 200 });
    expect(sheet?.columnWidths).toEqual({ name: 160 });
    expect(sheet?.columnOrder).toEqual(["no", "name"]);
    expect(sheet?.open).toBe(false);
    const [single, range] = sheet?.rows ?? [];
    expect(single).toMatchObject({
      name: "Speed",
      addressDraft: "100",
      dataType: "unsigned-0.1",
      pollingEnabled: false,
      cellText: "123",
    });
    expect(single?.registerValues).toEqual([{ value: 1230 }]);
    expect(range).toMatchObject({
      registerCount: 2,
      dataType: "hex",

      cellText: "12 34",
    });
    expect(range?.registers).toEqual([
      { name: "Hi", comment: "high", dataType: "unsigned" },
      { name: "Lo", comment: "low", dataType: "hex" },
    ]);
    // 位级注释/名称随公开交换格式往返。
    expect(range?.bitComments).toEqual([["carry"], null]);
    expect(range?.bitNames).toEqual([["carry flag"], null]);
    expect(value.connectionProfiles[0]).toMatchObject({
      protocol: "tcp",
      host: "192.168.1.10",
      unitId: 1,
    });
  });

  it("rejects a corrupted exchange file with structured error and no partial state", () => {
    const parsed = parseWorkspace(JSON.parse('{"schemaVersion":4,"name":42,"sheets":[]}'));
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error.code).toBe("WORKSPACE_SCHEMA_INVALID");
  });
});

describe("基础表类型与 bool dataType", () => {
  it("round-trip 基础表类型（coil/discrete-input/input-register）", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      w.sheets[0]!.type = "coil";
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.type).toBe("coil");
  });

  it("round-trip bool dataType", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const row = w.sheets[0]?.rows[0];
      if (row !== undefined) row.dataType = "bool";
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.rows[0]?.dataType).toBe("bool");
  });

  it("合法插件表类型仍通过（<pluginId>:<tableTypeId>）", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      w.sheets[0]!.type = "vendor-plugin:holding-register";
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
  });

  it("非法表类型（裸字符串非核心类型）被拒绝", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      w.sheets[0]!.type = "not-a-valid-type";
    });
    // workspaceSchema 直接校验（serializeWorkspace 对非法数据会 throw ZodError）。
    const result = workspaceSchema.safeParse(workspace);
    expect(result.success).toBe(false);
  });
});

describe("panelLayout persistence", () => {
  it("round-trips a custom sidebarWidth", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      w.panelLayout.sidebarWidth = 300;
    });

    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.panelLayout.sidebarWidth).toBe(300);
  });

  it("backfills the default sidebarWidth for legacy data without the field", () => {
    const workspace = createEmptyWorkspace();
    const legacy = JSON.parse(serializeWorkspace(workspace)) as Record<string, unknown>;
    const panelLayout = legacy.panelLayout as Record<string, unknown>;
    delete panelLayout.sidebarWidth;

    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // 0 是「随视口取默认宽度」的哨兵值（DEFAULT_SIDEBAR_WIDTH），不是固定像素。
    expect(parsed.value.panelLayout.sidebarWidth).toBe(DEFAULT_SIDEBAR_WIDTH);
  });
});

it("round-trips Unix timestamp words and exact integer text", () => {
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  const row = sheet?.rows[0];
  if (!row || !sheet) throw new Error("Missing fixture row");
  row.dataType = "unix-timestamp";
  row.registerCount = 4;
  row.cellText = "9007199254740993";
  row.registerValues = [0x20, 0, 0, 1].map((word) => {
    const result = RawRegisterValue.create(word);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  });
  sheet.rows = [row];
  const serialized = serializeWorkspace(workspace);
  const parsed = parseWorkspace(JSON.parse(serialized));
  if (!parsed.ok) throw new Error(parsed.error.code);
  expect(parsed.value.sheets[0]?.rows[0]).toEqual(row);
  expect(serializeWorkspace(parsed.value)).toBe(serialized);
});
