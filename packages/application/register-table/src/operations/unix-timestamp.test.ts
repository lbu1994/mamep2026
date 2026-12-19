import { describe, expect, it } from "vitest";
import {
  createEmptyRow,
  createRegisterSubRowMetas,
  createRegisterSheet,
  RegisterAddress,
} from "@mamep2026/domain";
import { commitCellText, retargetRowDataType } from "../validation/cell-text";
import {
  childDataType,
  commitChildCellText,
  setChildMeta,
} from "../rows/child-register";
import { applyReadValueToRow, applyReadValuesToRow } from "./row-operations";
import { commitAddress, isRowTypeCountValid } from "../validation/address";
import { buildPollingTargets, applyPollResult } from "./polling";

describe("Unix timestamp rows", () => {
  it("preserves every raw bit when switching types and editing child words", () => {
    const row = {
      ...createEmptyRow(),
      dataType: "unix-timestamp",
      registerCount: 4,
    };
    const result = commitCellText(row, "9007199254740993");
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.registerValues?.map((word) => word.value)).toEqual([
      0x20, 0, 0, 1,
    ]);
    const hex = retargetRowDataType(result.value, "hex");
    expect(hex.cellText).toBe("0020 0000 0000 0001");
    expect(retargetRowDataType(hex, "unix-timestamp").cellText).toBe(
      "9007199254740993",
    );
    expect(childDataType(result.value, 0)).toBe("hex");
    expect(
      createRegisterSubRowMetas(4, row.dataType).map((meta) => meta.dataType),
    ).toEqual(["hex", "hex", "hex", "hex"]);
    expect(
      setChildMeta(result.value, 0, { dataType: "unix-timestamp" }).ok,
    ).toBe(false);
    const child = commitChildCellText(result.value, 0, "0000");
    expect(child.ok && child.value.cellText).toBe(
      "1970-01-01 00:00:00.001 UTC",
    );
  });

  it("preserves UTC dates across width changes and rejects precision loss", () => {
    const row = {
      ...createEmptyRow(),
      dataType: "unix-timestamp",
      registerCount: 2,
      cellText: "2023-11-14 22:13:20 UTC",
    };
    const widened = commitAddress(row, "100-103", "dec");
    if (!widened.ok) throw new Error(widened.error.code);
    expect(widened.value.cellText).toBe("2023-11-14 22:13:20.000 UTC");
    expect(widened.value.registerValues).toBeNull();
    const narrowed = commitAddress(
      { ...widened.value, cellText: "2023-11-14 22:13:20.123 UTC" },
      "100-101",
      "dec",
    );
    if (!narrowed.ok) throw new Error(narrowed.error.code);
    expect(narrowed.value.cellText).toBe("2023-11-14 22:13:20.123 UTC");
    expect(commitCellText(narrowed.value, narrowed.value.cellText).ok).toBe(
      false,
    );
    expect(isRowTypeCountValid({ ...row, registerCount: 3 })).toBe(false);
  });

  it("applies complete polling results and rejects malformed widths without changing the row", () => {
    const sheet = createRegisterSheet("Timestamp", 0);
    const address = RegisterAddress.create(100);
    if (!address.ok) throw new Error(address.error.code);
    const row = {
      ...createEmptyRow(),
      dataType: "unix-timestamp",
      registerCount: 4,
      addressValue: address.value,
      pollingEnabled: true,
      cellText: "previous",
    };
    sheet.rows = [row];
    const event = {
      key: row.rowId,
      sheetId: sheet.sheetId,
      address: 100,
      route: { unitAddress: sheet.slaveAddress, protocol: "rtu" },
    };
    expect(buildPollingTargets([sheet])[0]?.quantity).toBe(4);
    expect(
      applyPollResult([sheet], event, [0, 0x18b, 0xcfe5, 0x687b])?.cellText,
    ).toBe("2023-11-14 22:13:20.123 UTC");
    expect(applyPollResult([sheet], event, [0, 0])).toBeNull();
    expect(applyPollResult([sheet], event, 0)).toBeNull();
    expect(applyReadValueToRow(row, 0).ok).toBe(false);
    expect(applyReadValuesToRow(row, [0, 0, 0, 65536]).ok).toBe(false);
    expect(row.cellText).toBe("previous");
    sheet.rows = [{ ...row, registerCount: 3 }];
    expect(buildPollingTargets([sheet])).toEqual([]);
  });
});
