/**
 * 内置贡献点 schema 单测：插件自带翻译 `title`。
 * pages/panels/settingsPages 使用必填本地化 `title`（`en-US` 必填、`zh-CN` 可选）；
 * theme 预设使用可选的 `LOCALIZED_TITLE_SCHEMA`（同样 `en-US` 必填、`zh-CN` 可选）。
 */
import { describe, expect, it } from "vitest";
import {
  PANELS_CONTRIBUTION_SCHEMA,
  TABLE_TYPE_CONTRIBUTION_SCHEMA,
  THEME_COLOR_PRESET_SCHEMA,
  COMMAND_CONTRIBUTION_SCHEMA,
  MENU_CONTRIBUTION_SCHEMA,
} from "./builtin-contribution-points";

it("表类型声明可按选项 ID 隐藏类型菜单项", () => {
  const table = {
    id: "registers",
    protocolId: "test",
    titleKey: "test.registers",
    definitionMode: "value",
  };
  expect(TABLE_TYPE_CONTRIBUTION_SCHEMA.parse(table)).toEqual(table);
  const filtered = { ...table, hiddenTypeOptions: ["bool", "custom:word"] };
  expect(TABLE_TYPE_CONTRIBUTION_SCHEMA.parse(filtered)).toEqual(filtered);
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse({
      ...table,
      hiddenTypeOptions: [""],
    }).success,
  ).toBe(false);
});

it("表类型必须声明 definitionMode", () => {
  const table = {
    id: "registers",
    protocolId: "test",
    titleKey: "test.registers",
  };
  expect(TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse(table).success).toBe(false);
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse({
      ...table,
      definitionMode: "identity",
    }).success,
  ).toBe(true);
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse({
      ...table,
      definitionMode: "other",
    }).success,
  ).toBe(false);
});

it("表类型可声明类型菜单白名单", () => {
  const table = {
    id: "registers",
    protocolId: "test",
    titleKey: "test.registers",
    definitionMode: "value",
  };
  const allowed = { ...table, allowedTypeOptions: ["hex", "unsigned"] };
  expect(TABLE_TYPE_CONTRIBUTION_SCHEMA.parse(allowed)).toEqual(allowed);
  for (const allowedTypeOptions of [
    [],
    [""],
    ["hex", "hex"],
    Array.from({ length: 65 }, (_, index) => `type-${index}`),
  ]) {
    expect(
      TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse({ ...table, allowedTypeOptions })
        .success,
    ).toBe(false);
  }
});

it("表类型可声明禁用写入", () => {
  const table = {
    id: "registers",
    protocolId: "test",
    titleKey: "test.registers",
    definitionMode: "value",
  };
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.parse({ ...table, writeDisabled: true }),
  ).toMatchObject({ writeDisabled: true });
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.parse({ ...table, writeDisabled: false }),
  ).toMatchObject({ writeDisabled: false });
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse({
      ...table,
      writeDisabled: "true",
    }).success,
  ).toBe(false);
});

it("表类型可隐藏核心列并声明新行默认类型", () => {
  const table = {
    id: "registers",
    protocolId: "test",
    titleKey: "test.registers",
    definitionMode: "value",
  };
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.parse({
      ...table,
      addressLayout: { bits: 16, stride: 1, defaultDataType: "unsigned" },
      hiddenColumns: ["type"],
    }),
  ).toMatchObject({
    hiddenColumns: ["type"],
    addressLayout: { defaultDataType: "unsigned" },
  });
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse({
      ...table,
      hiddenColumns: ["scale"],
    }).success,
  ).toBe(false);
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse({
      ...table,
      hiddenColumns: ["type", "type"],
    }).success,
  ).toBe(false);
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse({
      ...table,
      addressLayout: { bits: 16, stride: 1, defaultDataType: "" },
    }).success,
  ).toBe(false);
});

it("checks command identity, scope, targets and menu locations", () => {
  const cmd = {
    id: "read",
    titleKey: "read",
    scope: "device",
    operation: "read",
  };
  expect(COMMAND_CONTRIBUTION_SCHEMA.safeParse([cmd, cmd]).success).toBe(false);
  expect(
    COMMAND_CONTRIBUTION_SCHEMA.safeParse([{ ...cmd, scope: "table" }]).success,
  ).toBe(false);
  expect(
    COMMAND_CONTRIBUTION_SCHEMA.safeParse([
      {
        ...cmd,
        scope: "table",
        targetTableTypes: ["holding-register", "owner:holding-register"],
      },
    ]).success,
  ).toBe(true);
  for (const location of ["table.toolbar", "table.communication-menu"])
    expect(
      MENU_CONTRIBUTION_SCHEMA.safeParse([{ command: "read", location }])
        .success,
    ).toBe(true);
  expect(
    MENU_CONTRIBUTION_SCHEMA.safeParse([
      { command: "read", location: "sidebar" },
    ]).success,
  ).toBe(false);
});

describe("内置贡献点：插件自带翻译 title（方案 A）", () => {
  it("panels：页面 title 必填——中英文 / 仅英文均通过", () => {
    const bilingual = PANELS_CONTRIBUTION_SCHEMA.safeParse([
      {
        id: "overview",
        title: { "en-US": "Fixture Panel", "zh-CN": "夹具面板" },
        entry: "page.js",
      },
    ]);
    expect(bilingual.success).toBe(true);

    const englishOnly = PANELS_CONTRIBUTION_SCHEMA.safeParse([
      {
        id: "overview",
        title: { "en-US": "Fixture Panel" },
        entry: "page.js",
      },
    ]);
    expect(englishOnly.success).toBe(true);
  });

  it("panels：title 缺 en-US 或为空串 → 校验失败", () => {
    expect(
      PANELS_CONTRIBUTION_SCHEMA.safeParse([
        {
          id: "overview",
          title: { "zh-CN": "夹具面板" },
          entry: "page.js",
        },
      ]).success,
    ).toBe(false);
    expect(
      PANELS_CONTRIBUTION_SCHEMA.safeParse([
        {
          id: "overview",
          title: { "en-US": "" },
          entry: "page.js",
        },
      ]).success,
    ).toBe(false);
  });

  it("panels：id / title / entry 为必填，旧 titleKey 字段被拒绝", () => {
    expect(PANELS_CONTRIBUTION_SCHEMA.safeParse([{ id: "x" }]).success).toBe(
      false,
    );
    expect(
      PANELS_CONTRIBUTION_SCHEMA.safeParse([
        {
          id: "",
          title: { "en-US": "Fixture Panel" },
          entry: "page.js",
        },
      ]).success,
    ).toBe(false);
    expect(
      PANELS_CONTRIBUTION_SCHEMA.safeParse([
        { id: "overview", title: { "en-US": "Fixture Panel" } },
      ]).success,
    ).toBe(false);
    expect(
      PANELS_CONTRIBUTION_SCHEMA.safeParse([
        {
          id: "overview",
          titleKey: "fixture.panelTitle",
          title: { "en-US": "Fixture Panel" },
          entry: "page.js",
        },
      ]).success,
    ).toBe(false);
  });

  it("theme：预设 title 要求 en-US（zh-CN 可选）", () => {
    expect(
      THEME_COLOR_PRESET_SCHEMA.safeParse({
        id: "indigo",
        titleKey: "fixture.themeColor",
        title: { "en-US": "Indigo", "zh-CN": "靛蓝" },
        colorPrimary: "#4f46e5",
      }).success,
    ).toBe(true);
    expect(
      THEME_COLOR_PRESET_SCHEMA.safeParse({
        id: "indigo",
        titleKey: "fixture.themeColor",
        title: { "zh-CN": "靛蓝" },
        colorPrimary: "#4f46e5",
      }).success,
    ).toBe(false);
  });
});

it("rejects delimiters in a local table ID before workspace serialization", async () => {
  const { TABLE_TYPE_CONTRIBUTION_SCHEMA } =
    await import("./builtin-contribution-points");
  expect(
    TABLE_TYPE_CONTRIBUTION_SCHEMA.safeParse({
      id: "part:bad",
      protocolId: "test",
      titleKey: "t",
    }).success,
  ).toBe(false);
});
