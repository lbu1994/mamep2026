import { describe, expect, it } from "vitest";
import { applyDevHostThemeQuery, DEV_HOST_THEME_QUERY } from "./dev-host-theme";

const PAGE = '<!doctype html>\n<html lang="en">\n  <head></head>\n</html>';

describe("applyDevHostThemeQuery（开发模式宿主主题标记）", () => {
  it("查询参数为 dark / light 时写入根 <html>", () => {
    expect(
      applyDevHostThemeQuery(PAGE, "/?mamepVscode=1&mamepHostTheme=dark"),
    ).toContain('<html data-mamep-host-theme="dark" lang="en">');
    expect(
      applyDevHostThemeQuery(PAGE, "/?mamepHostTheme=light"),
    ).toContain('<html data-mamep-host-theme="light" lang="en">');
  });

  it("accepts only supported language values from the dev frame", () => {
    expect(applyDevHostThemeQuery(PAGE, "/?mamepLanguage=zh-CN&mamepHostTheme=dark"))
      .toContain('<html data-mamep-host-theme="dark" data-mamep-language="zh-CN" lang="en">');
    expect(applyDevHostThemeQuery(PAGE, "/?mamepLanguage=unknown")).toBe(PAGE);
  });

  it("缺失或非法值原样返回（回退到启动缓存）", () => {
    expect(applyDevHostThemeQuery(PAGE, "/?mamepVscode=1")).toBe(PAGE);
    expect(applyDevHostThemeQuery(PAGE, "/?mamepHostTheme=blue")).toBe(PAGE);
    expect(applyDevHostThemeQuery(PAGE, undefined)).toBe(PAGE);
  });

  it("只改写根标签，且只写入一次", () => {
    const result = applyDevHostThemeQuery(PAGE, "/?mamepHostTheme=dark");
    expect(result.split("data-mamep-host-theme").length - 1).toBe(1);
  });

  it("查询参数名与 VSCode 扩展 dev iframe 约定一致", () => {
    expect(DEV_HOST_THEME_QUERY).toBe("mamepHostTheme");
  });
});
