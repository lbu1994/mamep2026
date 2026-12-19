import { describe, expect, it } from "vitest";
import { createEmptyWorkspace } from "@mamep2026/domain";
import { parseWorkspace, serializeWorkspace } from "./schema";
import { mutate } from "./schema.test-utils";

describe("workspace schema round-trip", () => {
  it("serializes and parses an empty workspace preserving key fields", () => {
    const workspace = createEmptyWorkspace();
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const value = parsed.value;
    expect(value.workspaceId).toBe(workspace.workspaceId);
    expect(value.schemaVersion).toBe(workspace.schemaVersion);
    expect(value.sheets).toHaveLength(1);
    expect(value.connectionProfiles).toHaveLength(1);
    // 表级地址变换默认 null：不调整。
    expect(value.sheets[0]?.addressTransform).toBeNull();
    // 从站地址为表级字段：默认 1。
    expect(value.sheets[0]?.slaveAddress).toBe(1);
  });

  it("preserves row data and clears polling and trace selections on round-trip", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const sheet = w.sheets[0];
      if (sheet === undefined) return;
      sheet.rows.push({
        rowId: "row-1" as never,
        order: 0,
        name: "Speed Ref",
        comment: "unit: rpm",
        addressDraft: "0001",
        addressValue: { value: 1 } as never,
        registerCount: 1,
        dataType: "unsigned-0.1",
        pollingEnabled: true,
        cellText: "12.3",
        registerValues: [{ value: 123 }] as never,
        registers: null,
        bitComments: null,
        bitNames: null,
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // 默认表预置 defaultRowCount 个空行（default-50-rows 特性），push 的行在末尾。
    const row = parsed.value.sheets[0]?.rows.at(-1);
    expect(row).toBeDefined();
    expect(row?.name).toBe("Speed Ref");
    expect(row?.comment).toBe("unit: rpm");
    expect(row?.pollingEnabled).toBe(false);
    expect(row).not.toHaveProperty("traceEnabled");
    expect(row?.addressValue?.value).toBe(1);
    expect(row?.registerValues?.[0]?.value).toBe(123);
    expect(row?.cellText).toBe("12.3");
    expect(row?.dataType).toBe("unsigned-0.1");
  });

  it("rejects corrupted JSON data with a structured persistence error", () => {
    const result = parseWorkspace(JSON.parse('{"schemaVersion":"not-a-number"}'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.category).toBe("persistence");
      expect(result.error.code).toBe("WORKSPACE_SCHEMA_INVALID");
    }
  });

  it("rejects missing required fields", () => {
    const result = parseWorkspace({ schemaVersion: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("WORKSPACE_SCHEMA_INVALID");
  });

  it("round-trips range-row child metadata (registers)", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const sheet = w.sheets[0];
      if (sheet === undefined) return;
      sheet.rows.push({
        rowId: "row-range" as never,
        order: 0,
        name: "R",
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
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const row = parsed.value.sheets[0]?.rows.at(-1);
    expect(row?.registerCount).toBe(2);
    expect(row?.registers).toEqual([
      { name: "Hi", comment: "high", dataType: "unsigned" },
      { name: "Lo", comment: "low", dataType: "hex" },
    ]);
    // 位级注释随工作区往返。
    expect(row?.bitComments).toEqual([["carry"], null]);
    // 位级名称随工作区往返。
    expect(row?.bitNames).toEqual([["carry flag"], null]);
  });

  it("preserves unknown plugin settings", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      w.pluginStates = [
        {
          pluginId: "example" as never,
          enabled: true,
          settings: { vendorKey: "vendor-value", nested: { a: 1 } },
          lastKnownVersion: "1.0.0",
          permissions: ["panel"],
        },
      ];
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.pluginStates[0]?.settings.vendorKey).toBe("vendor-value");
  });

  it("defaults sheet registerRadix to dec for legacy data without the field", () => {
    const legacy = JSON.parse(serializeWorkspace(createEmptyWorkspace()));
    // 模拟老版本数据：sheet 无 registerRadix 字段。
    for (const sheet of legacy.sheets) {
      delete sheet.registerRadix;
    }
    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.registerRadix).toBe("dec");
  });

  it("preserves per-sheet registerRadix across a round-trip", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const sheet = w.sheets[0];
      if (sheet === undefined) return;
      sheet.registerRadix = "hex";
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.registerRadix).toBe("hex");
  });

  it("defaults sheet writeVerify to off for legacy data without the field", () => {
    const legacy = JSON.parse(serializeWorkspace(createEmptyWorkspace()));
    // 模拟老版本数据：sheet 无 writeVerify 字段。
    for (const sheet of legacy.sheets) {
      delete sheet.writeVerify;
    }
    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.writeVerify).toEqual({
      mode: "off",
      delayMs: null,
    });
  });

  it("preserves per-sheet writeVerify across a round-trip", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const sheet = w.sheets[0];
      if (sheet === undefined) return;
      sheet.writeVerify = { mode: "delayed", delayMs: 200 };
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.writeVerify).toEqual({
      mode: "delayed",
      delayMs: 200,
    });
  });

  it("defaults sheet columnWidths to {} for legacy data without the field", () => {
    const legacy = JSON.parse(serializeWorkspace(createEmptyWorkspace()));
    // 模拟老版本数据：sheet 无 columnWidths 字段。
    for (const sheet of legacy.sheets) {
      delete sheet.columnWidths;
    }
    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.columnWidths).toEqual({});
  });

  it("preserves per-sheet columnWidths across a round-trip", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const sheet = w.sheets[0];
      if (sheet === undefined) return;
      sheet.columnWidths = { name: 210, type: 90 };
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.columnWidths).toEqual({
      name: 210,
      type: 90,
    });
  });

  it("defaults sheet columnOrder to null for legacy data without the field", () => {
    const legacy = JSON.parse(serializeWorkspace(createEmptyWorkspace()));
    // 模拟老版本数据：sheet 无 columnOrder 字段。
    for (const sheet of legacy.sheets) {
      delete sheet.columnOrder;
    }
    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.columnOrder).toBeNull();
  });

  it("preserves per-sheet columnOrder across a round-trip", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const sheet = w.sheets[0];
      if (sheet === undefined) return;
      sheet.columnOrder = ["data", "name", "no"];
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.columnOrder).toEqual(["data", "name", "no"]);
  });

  it("defaults sheet open to true for legacy data without the field", () => {
    const legacy = JSON.parse(serializeWorkspace(createEmptyWorkspace()));
    // 模拟老版本数据：sheet 无 open 字段（关闭/打开状态引入）。
    for (const sheet of legacy.sheets) {
      delete sheet.open;
    }
    const parsed = parseWorkspace(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.open).toBe(true);
  });

  it("preserves per-sheet open across a round-trip", () => {
    const workspace = mutate(createEmptyWorkspace(), (w) => {
      const sheet = w.sheets[0];
      if (sheet === undefined) return;
      sheet.open = false;
    });
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.sheets[0]?.open).toBe(false);
  });
});
