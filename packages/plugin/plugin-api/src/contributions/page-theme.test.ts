import { describe, expect, it } from "vitest";
import { isPageThemeSnapshot, type PageThemeSnapshot } from "../sdk";

const theme = {
  mode: "light",
  mobileLayout: false,
  fontFamily: "system-ui",
  fontSize: 14,
  colors: {
    primary: "blue",
    text: "black",
    textSecondary: "gray",
    disabled: "gray",
    background: "white",
    surface: "white",
    elevated: "white",
    border: "gray",
    divider: "gray",
    success: "green",
    warning: "orange",
    error: "red",
  },
} satisfies PageThemeSnapshot;

describe("插件页面主题", () => {
  it("接受宿主布局与浮层颜色，拒绝无效的主题更新", () => {
    expect(isPageThemeSnapshot(theme)).toBe(true);
    expect(
      isPageThemeSnapshot({ ...theme, mode: "dark", mobileLayout: true }),
    ).toBe(true);
    for (const invalid of [
      null,
      { ...theme, mode: "auto" },
      { ...theme, fontSize: NaN },
      { ...theme, mobileLayout: 1 },
      { ...theme, colors: null },
      { ...theme, colors: { ...theme.colors, elevated: undefined } },
    ])
      expect(isPageThemeSnapshot(invalid)).toBe(false);
  });
});
