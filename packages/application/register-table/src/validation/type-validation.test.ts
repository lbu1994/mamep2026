import { describe, expect, it } from "vitest";
import {
  createEmptyRow,
  createRegisterSheet,
  dataTypes,
  ok,
  RegisterAddress,
  type CoreSheetType,
} from "@mamep2026/domain";
import {
  createDataTypeResolver,
  restrictDataTypeResolver,
} from "@mamep2026/data-conversion";
import { rowDataTypeError } from "./type-validation";
import { addRowAfter, insertRowBefore } from "../operations/row-operations";
import { buildPollingTargets, applyPollResult } from "../operations/polling";
import { retargetRowDataType } from "./cell-text";
import { pasteClipboardRows } from "../operations/row-clipboard";

describe("table data type contract", () => {
  it.each<CoreSheetType>(["coil", "discrete-input"])(
    "accepts only one Bool bit in %s",
    (type) => {
      for (const dataType of dataTypes) {
        expect(
          rowDataTypeError(type, { dataType, registerCount: 1 }) === null,
        ).toBe(dataType === "bool");
      }
      expect(
        rowDataTypeError(type, { dataType: "bool", registerCount: 2 })?.code,
      ).toBe("DATA_INVALID_REGISTER_COUNT");
      const sheet = createRegisterSheet("bits", 0, type);
      expect(sheet.rows.every((row) => row.dataType === "bool")).toBe(true);
      expect(addRowAfter(sheet, "missing").rows.at(-1)?.dataType).toBe("bool");
      expect(
        insertRowBefore(sheet, sheet.rows[0]?.rowId ?? "missing").rows[0]
          ?.dataType,
      ).toBe("bool");
    },
  );

  it.each<CoreSheetType>(["holding-register", "input-register"])(
    "checks register widths in %s",
    (type) => {
      const widths: Record<string, number[]> = {
        hex: [1, 2, 3, 4, 5],
        string: [1, 2, 3, 4, 5],
        unsigned: [1, 2, 4],
        signed: [1, 2, 4],
        binary: [1, 2, 3, 4],
        float32: [2],
        float64: [4],
        "unix-timestamp": [2, 4],
        bool: [],
      };
      for (const [dataType, allowed] of Object.entries(widths)) {
        for (const registerCount of [1, 2, 3, 4, 5]) {
          expect(
            rowDataTypeError(type, { dataType, registerCount }) === null,
          ).toBe(allowed.includes(registerCount));
        }
      }
      for (const dataType of dataTypes.filter((value) =>
        /^(unsigned|signed)-/.test(value),
      )) {
        expect(
          rowDataTypeError(type, { dataType, registerCount: 2 }),
        ).toBeNull();
        expect(
          rowDataTypeError(type, { dataType, registerCount: 3 })?.code,
        ).toBe("DATA_INVALID_REGISTER_COUNT");
      }
    },
  );

  it("rejects invalid child types while allowing a supported repair", () => {
    const row = {
      ...createEmptyRow(),
      registerCount: 2,
      registers: [{ name: "bit", comment: "kept", dataType: "bool" }],
    };
    expect(rowDataTypeError("holding-register", row)?.code).toBe(
      "DATA_INVALID_CHILD_TYPE",
    );
    row.registers = [{ name: "bit", comment: "kept", dataType: "binary" }];
    expect(rowDataTypeError("holding-register", row)).toBeNull();
  });

  it("preserves incompatible pasted text and never coerces nonzero values to true", () => {
    const sheet = createRegisterSheet("coil", 0, "coil");
    const result = pasteClipboardRows(
      sheet,
      "missing",
      [
        {
          name: "old",
          addressValue: 1,
          dataType: "hex",
          registerCount: 1,
          cellText: "0002",
          comment: "kept",
        },
      ],
      "dec",
    );
    const row = result.sheet.rows.at(-1);
    if (row === undefined) throw new Error("missing pasted row");
    expect(row.cellText).toBe("0002");
    expect(retargetRowDataType(row, "bool").cellText).toBe("0002");
    expect(
      retargetRowDataType({ ...row, cellText: "0001" }, "bool").cellText,
    ).toBe("1");
    expect(rowDataTypeError("coil", row)?.code).toBe(
      "DATA_TYPE_TABLE_MISMATCH",
    );
  });

  it("removes invalid polling targets and rejects their late results", () => {
    const sheet = createRegisterSheet("coil", 0, "coil");
    const address = RegisterAddress.create(10);
    if (!address.ok) throw new Error("invalid fixture address");
    const row = {
      ...createEmptyRow("coil"),
      addressValue: address.value,
      pollingEnabled: true,
    };
    sheet.rows = [row];
    const target = buildPollingTargets([sheet])[0];
    if (target === undefined) throw new Error("missing valid target");
    expect(applyPollResult([sheet], target, 1)?.cellText).toBe("1");
    sheet.rows = [{ ...row, dataType: "hex", cellText: "0000" }];
    expect(buildPollingTargets([sheet])).toEqual([]);
    expect(applyPollResult([sheet], target, 1)).toBeNull();
    expect(sheet.rows[0]?.cellText).toBe("0000");
  });

  it("requires active registered plugins and a single register", () => {
    const resolver = createDataTypeResolver();
    resolver.register("example:word", {
      unitCount: 1,
      parse: () => ok({ units: [1] }),
      format: (units) => `word:${units[0]}`,
    });
    const row = { dataType: "example:word", registerCount: 1 };
    const active = restrictDataTypeResolver(resolver, [row.dataType]);
    const disabled = restrictDataTypeResolver(resolver, []);
    expect(rowDataTypeError("input-register", row, active)).toBeNull();
    expect(
      rowDataTypeError("holding-register", { ...row, registerCount: 2 }, active)
        ?.code,
    ).toBe("DATA_INVALID_REGISTER_COUNT");
    expect(rowDataTypeError("coil", row, active)?.code).toBe(
      "DATA_TYPE_TABLE_MISMATCH",
    );
    expect(rowDataTypeError("holding-register", row, disabled)?.code).toBe(
      "DATA_UNSUPPORTED_TYPE",
    );
    expect(disabled.parse("1", row.dataType).ok).toBe(false);
    expect(disabled.list()).toEqual([]);
  });
});
