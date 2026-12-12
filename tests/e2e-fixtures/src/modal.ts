import { expect, type Locator } from "@playwright/test";

/**
 * 等待 antd Modal 入场 zoom 动画结束再与其内容交互。
 *
 * 动画期间弹窗内容会随容器缩放移动；Playwright 可能在动画开始前判定元素已稳定，
 * 点击随后落在位移后的坐标上而丢失（页签只获得焦点、不触发选中）。
 * rc-motion 在动画结束后移除 `-active` 类，以此作为「可安全交互」的信号。
 */
export async function waitForModalSettled(modal: Locator): Promise<void> {
  await expect(modal).toBeVisible();
  await expect(modal).not.toHaveClass(/ant-zoom-(appear|enter)-active/);
}
