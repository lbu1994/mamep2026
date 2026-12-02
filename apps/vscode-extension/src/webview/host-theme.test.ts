import { describe, expect, it } from "vitest";
import { HOST_THEME_ATTRIBUTE, withHostThemeAttribute } from "./host-theme";

describe("withHostThemeAttribute（首屏宿主主题标记）", () => {
  it("在根 <html> 标签上追加 data-mamep-host-theme，保留原有属性", () => {
    expect(withHostThemeAttribute('<html lang="en">\n<head></head>', "dark")).toBe(
      '<html lang="en" data-mamep-host-theme="dark">\n<head></head>',
    );
    expect(withHostThemeAttribute('<html lang="en">', "light")).toBe(
      '<html lang="en" data-mamep-host-theme="light">',
    );
  });

  it("无属性的 <html> 同样可以注入", () => {
    expect(withHostThemeAttribute("<html>", "dark")).toBe(
      `<html ${HOST_THEME_ATTRIBUTE}="dark">`,
    );
  });

  it("只改写根标签，不改动正文中出现的 html 字样", () => {
    const html = '<html lang="en"><body><p>&lt;html&gt;</p></body></html>';
    const result = withHostThemeAttribute(html, "dark");
    expect(result.startsWith('<html lang="en" data-mamep-host-theme="dark">')).toBe(
      true,
    );
    expect(result.split("data-mamep-host-theme").length - 1).toBe(1);
  });

  it("无根标签时原样返回（首屏回退到启动缓存）", () => {
    expect(withHostThemeAttribute("<body></body>", "dark")).toBe("<body></body>");
  });

  it("属性名与 apps/web 的 HOST_THEME_ATTRIBUTE 约定一致", () => {
    expect(HOST_THEME_ATTRIBUTE).toBe("data-mamep-host-theme");
  });
});
