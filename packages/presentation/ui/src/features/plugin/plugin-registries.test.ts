/**
 * plugin-registries 消费方单测：protocolForSheetType。
 */
import { describe, expect, it } from "vitest";
import {
  protocolForSheetType,
  tableTypeContributionForSheet,
  type TableTypeContribution,
} from "./plugin-registries";
import type { Contribution } from "@mamep2026/plugin-api/host";

const noContributions: readonly Contribution<TableTypeContribution>[] = [];

describe("protocolForSheetType", () => {
  it("核心 holding-register → rtu", () => {
    expect(protocolForSheetType("holding-register", noContributions, [])).toBe(
      "rtu",
    );
  });

  it("基础表：coil/discrete-input/input-register → 基础表 codec 协议 ID", () => {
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
        pluginId: "example-plugin",
        payload: {
          id: "holding-register",
          protocolId: "example-plugin",
          titleKey: "plugins.exampleTableTypeTitle",
          definitionMode: "value",
        },
      },
    ];
    expect(
      protocolForSheetType(
        "example-plugin:holding-register",
        contributions,
        ["example-plugin"],
      ),
    ).toBe("example-plugin");
  });

  it("插件表类型协议不在能力矩阵内 → 不可用", () => {
    const contributions: readonly Contribution<TableTypeContribution>[] = [
      {
        pluginId: "example-plugin",
        payload: {
          id: "holding-register",
          protocolId: "example-plugin",
          titleKey: "plugins.exampleTableTypeTitle",
          definitionMode: "value",
        },
      },
    ];
    expect(
      protocolForSheetType(
        "example-plugin:holding-register",
        contributions,
        [],
      ),
    ).toBe("");
  });

  it("未知表类型 → 不可用", () => {
    expect(protocolForSheetType("unknown:type", noContributions, [])).toBe("");
  });
});

describe("tableTypeContributionForSheet", () => {
  const contributions: readonly Contribution<TableTypeContribution>[] = [
    {
      pluginId: "example-plugin",
      payload: {
        id: "ulim-register",
        protocolId: "example-plugin",
        titleKey: "plugins.exampleTableTypeTitle",
        writeDisabled: true,
        definitionMode: "value",
      },
    },
  ];

  it("按 <pluginId>:<tableTypeId> 精确匹配", () => {
    expect(
      tableTypeContributionForSheet(
        "example-plugin:ulim-register",
        contributions,
      )?.payload.writeDisabled,
    ).toBe(true);
    expect(
      tableTypeContributionForSheet("other:ulim-register", contributions),
    ).toBeUndefined();
    expect(
      tableTypeContributionForSheet("example-plugin:other", contributions),
    ).toBeUndefined();
  });
});
