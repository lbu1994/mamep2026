import type { Locator, Page } from "@playwright/test";

/**
 * 等待活动表格的滚动容器高度连续 3 帧稳定。
 *
 * 表体可视高度由 ResizeObserver 在挂载后异步提交；该提交会重算虚拟窗口并重挂载行。
 * 若恰好发生在拖拽过程中，被拖行会卸载，拖拽静默取消。拖拽前先等布局落定。
 */
export async function waitForTableLayout(
  page: Page,
  maxFrames = 60,
): Promise<void> {
  await page.evaluate(
    (limit) =>
      new Promise<void>((resolve) => {
        const holder = document.querySelector<HTMLElement>(
          ".register-table-tabs .ant-tabs-content-active .ant-table-tbody-virtual-holder, " +
            ".register-table-tabs .ant-tabs-content-active .ant-table-body",
        );
        let previous = -1;
        let stable = 0;
        let frames = 0;
        const tick = (): void => {
          const height = holder?.getBoundingClientRect().height ?? 0;
          stable =
            height > 0 && Math.abs(height - previous) < 0.5 ? stable + 1 : 0;
          previous = height;
          frames += 1;
          if (stable >= 3 || frames >= limit) {
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    maxFrames,
  );
}

/**
 * 等待元素完成布局并返回其边界框。
 *
 * 表体高度由 ResizeObserver 在挂载后异步提交；在此之前活动表头/行已存在于 DOM，
 * 但可能尚未获得布局（`boundingBox()` 返回 null）。如果用 (0,0) 兜底起拖，
 * 鼠标按下会落在页面左上角，拖拽静默失效（偶发但可稳定复现）。
 * 因此这里轮询到有实际尺寸再返回，仍拿不到时直接报错，而不是退回假坐标。
 */
export async function layoutBox(
  locator: Locator,
  timeout = 5000,
): Promise<{
  x: number;
  y: number;
  width: number;
  height: number;
}> {
  const deadline = Date.now() + timeout;
  let previous: { x: number; y: number; width: number; height: number } | null =
    null;
  for (;;) {
    const box = await locator.boundingBox().catch(() => null);
    if (
      box !== null &&
      box.width > 0 &&
      box.height > 0 &&
      previous !== null &&
      Math.abs(previous.x - box.x) < 0.5 &&
      Math.abs(previous.y - box.y) < 0.5 &&
      Math.abs(previous.width - box.width) < 0.5 &&
      Math.abs(previous.height - box.height) < 0.5
    ) {
      return box;
    }
    if (Date.now() > deadline) {
      throw new Error("element has no stable layout box");
    }
    previous = box;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
