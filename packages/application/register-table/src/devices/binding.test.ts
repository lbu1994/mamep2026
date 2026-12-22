import { buildPollingTargets, applyPollResult } from "../operations/polling";
import { it, expect, describe } from "vitest";
import {
  createRegisterSheet,
  createEmptyRow,
  type DeviceDescription,
  type DeviceOrder,
} from "@mamep2026/domain";
import { createDataTypeResolver } from "@mamep2026/data-conversion";
import { buildDeviceIndex } from "./index-map";
import {
  applyDefinition,
  matchSheet,
  trackOverrides,
  matchAddress,
} from "./binding";
import { applyReadValuesToRow } from "../operations/row-operations";
import { commitCellText } from "../validation/cell-text";
import { commitAddress } from "../validation/address";
const resolver = createDataTypeResolver();
const sheet = createRegisterSheet("Meter", 1);
function index(order: DeviceOrder = {}, address = 100, id = "voltage") {
  const d: DeviceDescription = {
    schemaVersion: 0,
    publisher: "demo",
    id: "meter",
    name: "Meter",
    version: "1.0.0",
    ...order,
    addressSpaces: {
      main: {
        tableTypes: ["holding-register", "input-register"],
        registers: [
          {
            id,
            name: { "en-US": "Voltage", "zh-CN": "电压" },
            aliases: ["V1"],
            address,
            dataType: "uint32",
            unit: "V",
            min: 0,
            max: 100,
            default: 5,
          },
        ],
      },
    },
  };
  return buildDeviceIndex(d, "demo", sheet, "en-US");
}
function make(i = index()) {
  const item = i.items[0];
  if (!item) throw Error();
  return applyDefinition(sheet, createEmptyRow(), item, i, resolver);
}
describe("Device rows", () => {
  it.each([
    ["big", "high-first", [0x1234, 0x5678]],
    ["little", "high-first", [0x3412, 0x7856]],
    ["big", "low-first", [0x5678, 0x1234]],
    ["little", "low-first", [0x7856, 0x3412]],
  ] as const)(
    "preserves raw words for %s / %s",
    (byteOrder, wordOrder, words) => {
      const row = make(index({ byteOrder, wordOrder }));
      const result = applyReadValuesToRow(
        row,
        [...words],
        sheet.addressLayout,
        resolver,
      );
      if (!result.ok) throw Error(result.error.code);
      expect(result.value.cellText).toBe("305419896");
      expect(result.value.registerValues?.map((v) => v.value)).toEqual(words);
      const edited = commitCellText(row, "305419896", resolver);
      if (!edited.ok) throw Error(edited.error.code);
      expect(edited.value.registerValues?.map((v) => v.value)).toEqual(words);
    },
  );
  it("keeps explicit ranges and prevents initial width changes", () => {
    const i = index(),
      row = createEmptyRow();
    const range = commitAddress(row, "99-101", "dec");
    if (!range.ok) throw Error();
    const expanded = matchAddress(sheet, row, range.value, i, resolver);
    expect(expanded.registerCount).toBe(3);
    expect(expanded.registers?.[1]?.name).toBe("Voltage [0]");
    expect(
      matchSheet(
        { ...sheet, rows: [{ ...make(), registerCount: 1 }] },
        i,
        resolver,
        "all",
      ).rows[0]?.registerCount,
    ).toBe(1);
  });
  it("tracks overrides by ID and detaches removed definitions even if their address is reused", () => {
    const i = index(),
      row = make(i);
    const edited = trackOverrides(
      row,
      {
        ...row,
        name: "Custom",
        comment: "Test",
        cellText: "1",
        registerValues: [{ value: 0 }, { value: 1 }],
      },
      i,
    );
    const original = { ...sheet, rows: [edited], device: i.binding };
    const moved = matchSheet(original, index({}, 110), resolver, "upgrade")
      .rows[0];
    expect(moved).toMatchObject({
      name: "Custom",
      comment: "Test",
      cellText: "",
      registerValues: null,
      addressValue: { value: 110 },
    });
    const removed = matchSheet(
      original,
      index({}, 100, "new"),
      resolver,
      "upgrade",
    ).rows[0];
    expect(removed?.definition?.id).toBeUndefined();
    expect(removed?.cellText).toBe("1");
    expect(i.search("电压")).toEqual(i.search("v1"));
    expect(i.items[0]?.description).toContain("Max: 100");
  });
});

it("rejects late poll results when only word order changed", () => {
  const i = index(),
    row = { ...make(i), pollingEnabled: true },
    before = { ...sheet, rows: [row], device: i.binding };
  const target = buildPollingTargets([before])[0];
  if (!target) throw Error();
  const after = matchSheet(
    before,
    index({ wordOrder: "low-first" }),
    resolver,
    "upgrade",
  );
  expect(after.rows[0]?.pollingEnabled).toBe(false);
  expect(applyPollResult([before], target, [0, 1])?.cellText).toBe("1");
  expect(applyPollResult([after], target, [0, 1])).toBeNull();
});

describe("Bit definition display defaults", () => {
  it.each([1, 2, 3, 4, 5])(
    "uses binary on every word of a %i-word definition",
    (count) => {
      const device = index().device;
      const r = device.addressSpaces.main?.registers[0];
      if (!r) throw Error();
      r.dataType = "hex";
      r.count = count;
      r.bits = [{ word: 0, bit: 3, name: "Trip" }];
      const idx = buildDeviceIndex(device, "demo", sheet, "en-US");
      const row = make(idx);
      expect(row.dataType).toBe(count > 4 ? "hex" : "binary");
      expect(row.bitNames?.[0]?.[3]).toBe("Trip");
      if (count > 1)
        expect(row.registers?.map((w) => w.dataType)).toEqual(
          Array(count).fill("binary"),
        );
      expect(r.dataType).toBe("hex");
      expect(
        make(buildDeviceIndex(device, "demo", sheet, "en-US", false)).dataType,
      ).toBe("hex");
    },
  );
  it("keeps manual display overrides across a field-only definition refresh", () => {
    const device = index().device;
    const r = device.addressSpaces.main?.registers[0];
    if (!r) throw Error();
    r.bitFields = [{ word: 1, startBit: 2, width: 2, name: "Mode" }];
    const idx = buildDeviceIndex(device, "demo", sheet, "en-US");
    const row = make(idx);
    expect(row.dataType).toBe("binary");
    const edited = trackOverrides(row, { ...row, dataType: "hex" }, idx);
    const updated = matchSheet(
      { ...sheet, rows: [edited] },
      idx,
      resolver,
      "upgrade",
    ).rows[0];
    expect(updated?.dataType).toBe("hex");
    expect(updated?.registers?.map((w) => w.dataType)).toEqual([
      "binary",
      "binary",
    ]);
    expect(updated?.bitNames?.[1]?.[2]).toBe("Mode [0]");
  });
});
