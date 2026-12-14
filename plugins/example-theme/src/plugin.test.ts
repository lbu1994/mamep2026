import { describe, expect, it } from "vitest";
import { THEME_CONTRIBUTION_SCHEMA } from "@mamep2026/plugin-api/host";
import { EXAMPLE_THEME_PLUGIN_ID, exampleThemeManifest } from "./plugin";

import { createTestRegistry as makeRegistry } from "@mamep2026/plugin-api/testing";

describe("example-theme 插件（2026-09-03 自 example-panel 剥离）", () => {
  it("注册成功：installed 来源、无 runtime、theme 贡献（含插件自带 title 多语言）", () => {
    const registry = makeRegistry();
    const result = registry.register(exampleThemeManifest, {
      source: "installed",
    });
    expect(result.ok).toBe(true);
    expect(registry.getSource(EXAMPLE_THEME_PLUGIN_ID)).toBe("installed");
    expect(registry.getRuntime(EXAMPLE_THEME_PLUGIN_ID)).toBeUndefined();
    expect(registry.getExecutionMode(EXAMPLE_THEME_PLUGIN_ID)).toBeNull();
    expect(registry.getLifecycleState(EXAMPLE_THEME_PLUGIN_ID)).toBe(
      "registered",
    );
    expect(registry.list()).toHaveLength(1);

    // 主题色贡献：注册为「可选主题色」数组；经贡献点 schema 校验取类型。
    const theme = THEME_CONTRIBUTION_SCHEMA.parse(
      exampleThemeManifest.contributes.themes,
    );
    expect(theme).toHaveLength(1);
    expect(theme?.[0]?.id).toBe("indigo");
    expect(theme?.[0]?.titleKey).toBe("plugins.exampleThemeColor");
    // 方案 A：插件自带 i18n title；缺失语言回退英文。
    expect(theme?.[0]?.title?.["en-US"]).toBe("Indigo");
    expect(theme?.[0]?.title?.["zh-CN"]).toBe("靛蓝");
    //仅需单一明亮主色（种子）；暗色/hover/active 由 antd 算法派生。
    expect(theme?.[0]?.colorPrimary).toBe("#4f46e5");
    expect("colorLink" in (theme?.[0] as Record<string, unknown>)).toBe(false);
  });

  it("permissions 声明 theme（主题色权限）", () => {
    expect(exampleThemeManifest.permissions).toEqual(["theme"]);
  });
});
