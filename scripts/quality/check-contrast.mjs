// scripts/quality/check-contrast.mjs
// Mamep2026 设计令牌 WCAG 2.2 AA 对比度实测（Node 运行）。
//
// 颜色值来源：
//   - antd 公开令牌 theme.getDesignToken({ algorithm })（品牌色 / 链接色 / 选中态，
//随库升级自动跟随，无硬编码字面量）
//   - packages/presentation/ui-theme/src/workbench.css and contrast.ts
//
// 用法：node scripts/quality/check-contrast.mjs
// 输出逐项比值表；任何 AA 项不达标退出码 1。

import { readFileSync } from "node:fs";
import { parseColor, solidButtonColors } from "../../packages/presentation/ui-theme/src/contrast.ts";
import { theme as antdTheme } from "antd";

/* antd 运行时默认令牌（浅/暗算法） */
const lightToken = antdTheme.getDesignToken({
  algorithm: antdTheme.defaultAlgorithm,
});
const darkToken = antdTheme.getDesignToken({
  algorithm: antdTheme.darkAlgorithm,
});

/* ---------- 工具 ---------- */

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`invalid color: ${hex}`);
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function contrast(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/* ---------- 主题调色板（与 theme.ts / antd 算法一致） ---------- */

const css = readFileSync(new URL("../../packages/presentation/ui-theme/src/workbench.css", import.meta.url), "utf8");

function hex({ r, g, b }) {
  return "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

function mix(primary, foreground, weight) {
  const a = parseColor(primary);
  const b = parseColor(foreground);
  const channel = (key) => a[key] * weight + b[key] * (1 - weight);
  return hex({ r: channel("r"), g: channel("g"), b: channel("b") });
}

function palette(selector, token) {
  const block = css.split(selector + " {")[1].split("}")[0];
  const value = (name) => {
    const color = block.split("--mamep-" + name + ": ")[1]?.split(";")[0];
    if (!color) throw new Error("Missing theme color " + name);
    return color;
  };
  const primary = value("text-primary");
  return {
    bgApp: value("bg-app"),
    tabBar: mix(primary, value("bg-app"), 0.14),
    bgNav: value("bg-nav"),
    bgPanel: value("bg-panel"),
    bgElevated: value("bg-elevated"),
    bgHeader: value("table-header-bg"),
    bgStripe: value("table-row-striped-bg"),
    textPrimary: primary,
    textSecondary: value("text-secondary"),
    textTertiary: value("text-tertiary"),
    textDisabled: value("text-disabled"),
    button: hex(parseColor(solidButtonColors(token.colorPrimary).colorPrimary)),
    accent: mix(token.colorPrimary, primary, 0.55),
    brandBg: token.colorPrimaryBg,
    focusRing: mix(token.colorPrimary, primary, 0.7),
    success: value("status-success"),
    warning: value("status-warning"),
    error: value("status-error"),
    messages: ["info", "success", "warning", "error"].map((level) => ({
      name: "消息 " + level,
      fg: value("message-" + level + "-ink"),
      bg: value("message-" + level + "-bg"),
      min: 4.5,
      note: "级别标签与提示图标",
    })),
  };
}
const LIGHT = palette(":root", lightToken);
const DARK = palette('[data-mamep-theme="dark"]', darkToken);

/* ---------- 检查项 ---------- */

const REQUIREMENTS = (p) => [
  ...p.messages,
  { name: "Tab label", fg: p.textPrimary, bg: p.tabBar, min: 4.5, note: "Inactive tab" },
  { name: "Active tab", fg: p.bgPanel, bg: p.accent, min: 4.5, note: "Label and close icon" },
  { name: "Tab selection", fg: p.accent, bg: p.tabBar, min: 3, note: "Capsule" },
  { name: "Header", fg: p.textSecondary, bg: p.bgHeader, min: 4.5, note: "Label" },
  { name: "Stripe", fg: p.textPrimary, bg: p.bgStripe, min: 4.5, note: "Data" },
  ...[
    ["App", p.bgApp],
    ["Navigation", p.bgNav],
    ["Panel", p.bgPanel],
    ["Overlay", p.bgElevated],
  ].map(([name, bg]) => ({ name, fg: p.textPrimary, bg, min: 4.5, note: "Body" })),
  {
    name: "次要文字 / 面板背景",
    fg: p.textSecondary,
    bg: p.bgPanel,
    min: 4.5,
    note: "正文",
  },
  {
    name: "辅助文字 / 面板背景",
    fg: p.textTertiary,
    bg: p.bgPanel,
    min: 4.5,
    note: "小字(11-12px)",
  },
  {
    name: "辅助文字 / 导航背景",
    fg: p.textTertiary,
    bg: p.bgNav,
    min: 4.5,
    note: "小字(11-12px)",
  },
  {
    name: "禁用文字 / 面板背景",
    fg: p.textDisabled,
    bg: p.bgPanel,
    min: 3.0,
    note: "Disabled(豁免,可读性目标)",
  },
  {
    name: "主按钮文字 / 品牌色",
    fg: "#ffffff",
    bg: p.button,
    min: 4.5,
    note: "Primary 按钮",
  },
  {
    name: "品牌文字 / 面板背景",
    fg: p.accent,
    bg: p.bgPanel,
    min: 4.5,
    note: "链接/强调(colorLink)",
  },
  {
    name: "选中态文字 / 选中背景",
    fg: p.accent,
    bg: p.brandBg,
    min: 4.5,
    note: "侧栏选中/页签",
  },
  {
    name: "焦点环 / 面板背景",
    fg: p.focusRing,
    bg: p.bgPanel,
    min: 3.0,
    note: "Focus ring(非文字)",
  },
  {
    name: "成功 / 面板背景",
    fg: p.success,
    bg: p.bgPanel,
    min: 3.0,
    note: "状态(配合文字/图标)",
  },
  {
    name: "警告 / 面板背景",
    fg: p.warning,
    bg: p.bgPanel,
    min: 3.0,
    note: "状态(配合文字/图标)",
  },
  {
    name: "错误 / 面板背景",
    fg: p.error,
    bg: p.bgPanel,
    min: 3.0,
    note: "状态(配合文字/图标)",
  },
];

/* ---------- 主流程 ---------- */

function run(name, palette) {
  console.log(`\n=== ${name} ===`);
  let failed = 0;
  for (const r of REQUIREMENTS(palette)) {
    const ratio = contrast(r.fg, r.bg);
    const ok = ratio >= r.min;
    if (!ok) failed += 1;
    console.log(
      `${ok ? "PASS" : "FAIL"}  ${String(ratio.toFixed(2)).padStart(5)}:1  >= ${r.min}  ${r.name}  (${r.note})  [${r.fg} on ${r.bg}]`,
    );
  }
  return failed;
}

const failed = run("Light", LIGHT) + run("Dark", DARK);
console.log(`\n${failed === 0 ? "全部达标 ✓" : `${failed} 项未达标 ✗`}`);
process.exit(failed === 0 ? 0 : 1);
