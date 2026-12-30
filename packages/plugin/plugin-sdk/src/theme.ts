import type { PageThemeSnapshot as ThemeSnapshot } from "@mamep2026/plugin-api/sdk";

// 选择器浮层可直接挂在 iframe 的 body 下，不能只在插件根节点设置颜色。
export function applyTheme({
  mode,
  mobileLayout,
  colors,
  fontFamily,
  fontSize,
}: ThemeSnapshot) {
  const root = document.documentElement;
  root.dataset.mamepTheme = mode;
  root.dataset.mamepMobile = String(mobileLayout);
  root.style.setProperty("--mamep-page-font", fontFamily);
  root.style.setProperty("--mamep-page-size", fontSize + "px");
  for (const [key, value] of Object.entries(colors)) {
    root.style.setProperty("--mamep-page-" + key, value);
  }
}
