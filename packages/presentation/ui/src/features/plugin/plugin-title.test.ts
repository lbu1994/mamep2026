import { describe, expect, it } from "vitest";
import { pluginLocalizedTitle } from "./plugin-title";

const translate = (key: string): string =>
  key === "fixture.panelTitle" ? "Panel (app i18n)" : key;

describe("pluginLocalizedTitle（方案 A：插件自带翻译，2026-09-12 抽为通用）", () => {
  const withTitle = {
    "en-US": "Fixture Panel",
    "zh-CN": "夹具面板",
  };

  it("当前语言命中时用该语言", () => {
    expect(
      pluginLocalizedTitle(
        withTitle,
        "fixture.panelTitle",
        "zh-CN",
        translate,
      ),
    ).toBe("夹具面板");
    expect(
      pluginLocalizedTitle(
        withTitle,
        "fixture.panelTitle",
        "en-US",
        translate,
      ),
    ).toBe("Fixture Panel");
  });

  it("当前语言缺失（zh-CN 未提供）时回退英文", () => {
    expect(
      pluginLocalizedTitle(
        { "en-US": "Fixture Panel" },
        "fixture.panelTitle",
        "zh-CN",
        translate,
      ),
    ).toBe("Fixture Panel");
  });

  it("未知语言回退英文", () => {
    expect(
      pluginLocalizedTitle(
        withTitle,
        "fixture.panelTitle",
        "ja-JP",
        translate,
      ),
    ).toBe("Fixture Panel");
  });

  it("无 title 时回退应用 i18n 的 titleKey；i18n 未命中则原样返回 key", () => {
    expect(
      pluginLocalizedTitle(
        undefined,
        "fixture.panelTitle",
        "zh-CN",
        translate,
      ),
    ).toBe("Panel (app i18n)");
    expect(
      pluginLocalizedTitle(
        undefined,
        "plugins.unknownTitleKey",
        "zh-CN",
        translate,
      ),
    ).toBe("plugins.unknownTitleKey");
  });
});
