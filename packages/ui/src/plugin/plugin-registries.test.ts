/**
 * plugin-registries 消费方单测：protocolForSheetType。
 */
import { describe, expect, it } from "vitest";
import {
  protocolForSheetType,
  type TableTypeContribution,
} from "./plugin-registries";
import type { Contribution } from "@mamep2026/plugin-api";

const noContributions: readonly Contribution<TableTypeContribution>[] = [];

describe("protocolForSheetType", () => {
  it("核心 holding-register → rtu", () => {
    expect(protocolForSheetType("holding-register", noContributions, [])).toBe(
      "rtu",
    );
  });

  it("基础表（ADR-043 E-2）：coil/discrete-input/input-register → 基础表 codec 协议 ID", () => {
    const supported = [
      "modbus-basic-tables:coil",
      "modbus-basic-tables:discrete-input",
      "modbus-basic-tables:input-register",
    ];
    expect(protocolForSheetType("coil", noContributions, supported)).toBe(
      "modbus-basic-tables:coil",
    );
    expect(
      protocolForSheetType("discrete-input", noContributions, supported),
    ).toBe("modbus-basic-tables:discrete-input");
    expect(
      protocolForSheetType("input-register", noContributions, supported),
    ).toBe("modbus-basic-tables:input-register");
  });

  it("基础表协议不在能力矩阵内 → 不可用（能力门控）", () => {
    expect(protocolForSheetType("coil", noContributions, [])).toBe("");
  });

  it("插件表类型 → 查 tableType 贡献的 protocolId", () => {
    const contributions: readonly Contribution<TableTypeContribution>[] = [
      {
        pluginId: "yaskawa-memobus-non-contiguous-rw",
        payload: {
          id: "holding-register",
          protocolId: "yaskawa-memobus-non-contiguous-rw",
          titleKey: "plugins.yaskawaTableTypeTitle",
        },
      },
    ];
    expect(
      protocolForSheetType(
        "yaskawa-memobus-non-contiguous-rw:holding-register",
        contributions,
        ["yaskawa-memobus-non-contiguous-rw"],
      ),
    ).toBe("yaskawa-memobus-non-contiguous-rw");
  });

  it("插件表类型协议不在能力矩阵内 → 不可用", () => {
    const contributions: readonly Contribution<TableTypeContribution>[] = [
      {
        pluginId: "yaskawa-memobus-non-contiguous-rw",
        payload: {
          id: "holding-register",
          protocolId: "yaskawa-memobus-non-contiguous-rw",
          titleKey: "plugins.yaskawaTableTypeTitle",
        },
      },
    ];
    expect(
      protocolForSheetType(
        "yaskawa-memobus-non-contiguous-rw:holding-register",
        contributions,
        [],
      ),
    ).toBe("");
  });

  it("未知表类型 → 不可用", () => {
    expect(protocolForSheetType("unknown:type", noContributions, [])).toBe("");
  });
});
