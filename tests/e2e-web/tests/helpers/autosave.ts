import { expect, type Page } from "@playwright/test";

/**
 * 等待「最近一次用户输入」之后的自动保存落盘，替代固定 sleep。
 *
 * 探针包装 IDBObjectStore.prototype.put（原生与 idb 库均经由它写入），并在捕获阶段记录用户输入时间。
 * 保存快照取自写入开始时的最新状态，因此：某次输入之后开始过一次 put，且当前没有未完成的写事务，
 * 该写入即包含此前全部变更。纯 localStorage 偏好（主题、语言）不经 IndexedDB，不应使用本函数。
 *
 * 注意：若最后一次输入不产生写入，本函数会超时失败；应把等待放在最后一次数据变更之后，
 * 而不是页签切换之后。
 */
export async function waitForAutosave(page: Page): Promise<void> {
  // 探针必须在页面脚本运行前安装（见 helpers/test.ts），否则之前的写入不可见。
  const installed = await page.evaluate(
    () =>
      (window as unknown as { __mamepWriteProbe?: unknown })
        .__mamepWriteProbe !== undefined,
  );
  if (!installed) {
    throw new Error("write probe missing: import test from helpers/test");
  }
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const probe = (
            window as unknown as {
              __mamepWriteProbe?: {
                pending: number;
                lastPutAt: number;
                lastInputAt: number;
              };
            }
          ).__mamepWriteProbe;
          return (
            probe !== undefined &&
            probe.pending === 0 &&
            probe.lastPutAt > probe.lastInputAt
          );
        }),
      { timeout: 10_000 },
    )
    .toBe(true);
}

/**
 * 页面内写入探针（幂等）。由 helpers/test.ts 通过 addInitScript 在页面脚本之前安装：
 * 应用会缓存 IndexedDB 方法的调用路径，若探针晚于首次写入安装，之后的写入可能不被观察。
 */
export function installWriteProbe(): void {
  const host = window as unknown as {
    __mamepWriteProbe?: { pending: number; lastPutAt: number; lastInputAt: number };
  };
  if (host.__mamepWriteProbe === undefined) {
    const probe = { pending: 0, lastPutAt: 0, lastInputAt: 0 };
    host.__mamepWriteProbe = probe;
    // 捕获阶段早于应用的事件处理：记录最近一次用户输入的时间。无防抖的保存会在处理函数内同步开始写入。
    for (const type of [
      "pointerup",
      "mouseup",
      "click",
      "keyup",
      "input",
      "change",
      "dragend",
      "drop",
    ]) {
      window.addEventListener(
        type,
        () => {
          probe.lastInputAt = performance.now();
        },
        { capture: true },
      );
    }
    const counted = new WeakSet<IDBTransaction>();
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore["put"]>
    ): IDBRequest<IDBValidKey> {
      probe.lastPutAt = performance.now();
      const transaction = this.transaction;
      if (transaction !== null && !counted.has(transaction)) {
        counted.add(transaction);
        probe.pending += 1;
        const settle = (): void => {
          probe.pending -= 1;
        };
        transaction.addEventListener("complete", settle, { once: true });
        transaction.addEventListener("abort", settle, { once: true });
      }
      return originalPut.apply(this, args);
    } as IDBObjectStore["put"];
  }
}
