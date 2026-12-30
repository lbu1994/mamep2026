import type { ThemeConfig } from "antd";

export const menuItemHeight = (mobile: boolean) => mobile ? 44 : 34;

// 仅配置弹层相关令牌，选择框及常驻导航保留各自的控件尺寸。
export const menuComponents = {
  Dropdown: { paddingBlock: 4 },
  Select: {
    optionHeight: menuItemHeight(false),
    optionSelectedFontWeight: 600,
  },
  Cascader: { optionSelectedFontWeight: 600 },
} satisfies ThemeConfig["components"];
