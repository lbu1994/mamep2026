import { useEffect } from "react";
import { flushSync } from "react-dom";
import type { useTableControls } from "./useTableControls";

export function useTableFocus(tableControlsModel: ReturnType<typeof useTableControls>) {
  const { flexRef, tableKeyboardScrollRef } = tableControlsModel;
  useEffect(() => {
    const flexEl = flexRef.current;
    if (flexEl === null) return;
    const markTableKeyboardScroll = (): void => {
      tableKeyboardScrollRef.current = true;
    };
    const clearTableKeyboardScrollOutside = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node) || !flexEl.contains(target)) {
        tableKeyboardScrollRef.current = false;
      }
    };
    flexEl.addEventListener("pointerdown", markTableKeyboardScroll, true);
    document.addEventListener("pointerdown", clearTableKeyboardScrollOutside, true);
    return () => {
      flexEl.removeEventListener("pointerdown", markTableKeyboardScroll, true);
      document.removeEventListener("pointerdown", clearTableKeyboardScrollOutside, true);
      tableKeyboardScrollRef.current = false;
    };
  }, [flexRef, tableKeyboardScrollRef]);
}

export function useVirtualScroll(tableControlsModel: ReturnType<typeof useTableControls>) {
  const {
    flexRef,
    deferredCellRenderStore,
    wheelFrameRef,
    tableRef,
    pendingWheelDeltaRef,
    rowHeight,
    queueTableScrollRef,
    tableKeyboardScrollRef,
  } = tableControlsModel;
  useEffect(() => {
    const flexEl = flexRef.current;
    if (flexEl === null) return;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let expectedScrollTop: number | null = null;
    let lastScrollTop =
      flexEl.querySelector<HTMLElement>(".ant-table-tbody-virtual-holder")?.scrollTop ?? 0;
    const findVirtualHolder = (): HTMLElement | null =>
      flexEl.querySelector<HTMLElement>(".ant-table-tbody-virtual-holder");
    const markScrolling = (): void => {
      deferredCellRenderStore.setScrollingForRender(true);
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = null;
        deferredCellRenderStore.setScrolling(false);
      }, 48);
    };
    const stepQueuedScroll = (): void => {
      wheelFrameRef.current = null;
      const holder = findVirtualHolder();
      const table = tableRef.current;
      const pending = pendingWheelDeltaRef.current;
      if (holder === null || table === null) {
        if (pending !== 0 || expectedScrollTop !== null) {
          wheelFrameRef.current = requestAnimationFrame(stepQueuedScroll);
        }
        return;
      }
      if (expectedScrollTop !== null && Math.abs(holder.scrollTop - expectedScrollTop) > 0.5) {
        wheelFrameRef.current = requestAnimationFrame(stepQueuedScroll);
        return;
      }
      expectedScrollTop = null;
      if (pending === 0) return;
      const direction = pending > 0 ? 1 : -1;
      const step = direction * Math.min(Math.abs(pending), rowHeight * 3);
      pendingWheelDeltaRef.current -= step;
      const maxScrollTop = Math.max(0, holder.scrollHeight - holder.clientHeight);
      const nextScrollTop = Math.min(maxScrollTop, Math.max(0, holder.scrollTop + step));
      markScrolling();
      expectedScrollTop = nextScrollTop;
      table.scrollTo({ top: nextScrollTop });
      if (pendingWheelDeltaRef.current !== 0 || expectedScrollTop !== null) {
        wheelFrameRef.current = requestAnimationFrame(stepQueuedScroll);
      }
    };
    const queueTableScroll = (delta: number): boolean => {
      if (
        !Number.isFinite(delta) ||
        delta === 0 ||
        findVirtualHolder() === null ||
        tableRef.current === null
      ) {
        return false;
      }
      pendingWheelDeltaRef.current += delta;
      markScrolling();
      if (wheelFrameRef.current === null) {
        wheelFrameRef.current = requestAnimationFrame(stepQueuedScroll);
      }
      return true;
    };
    queueTableScrollRef.current = queueTableScroll;
    const handleWheel = (event: WheelEvent): void => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }
      const holder = findVirtualHolder();
      if (holder === null || !(event.target instanceof Node) || !holder.contains(event.target)) {
        return;
      }
      tableKeyboardScrollRef.current = true;
      // 在 rc-virtual-list 更新窗口前写入快照；大幅滚轮用公开 TableRef 分帧滚动，
      // 小幅滚轮仍走原生路径，避免虚拟窗口整页替换时短暂空白。
      if (Math.abs(event.deltaY) <= rowHeight * 4) {
        markScrolling();
        return;
      }
      if (!queueTableScroll(event.deltaY)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const handleScroll = (event: Event): void => {
      const holder = event.target;
      if (
        !(holder instanceof HTMLElement) ||
        !holder.classList.contains("ant-table-tbody-virtual-holder")
      ) {
        return;
      }
      const nextScrollTop = holder.scrollTop;
      const delta = Math.abs(nextScrollTop - lastScrollTop);
      lastScrollTop = nextScrollTop;
      if (delta < rowHeight) return;
      markScrolling();
      // Native scrollbar jumps move the holder before the virtual window updates.
      // Commit the public scrollTo result in this event, before the next paint.
      flushSync(() => tableRef.current?.scrollTo({ top: nextScrollTop }));
    };
    flexEl.addEventListener("scroll", handleScroll, {
      capture: true,
      passive: true,
    });
    flexEl.addEventListener("wheel", handleWheel, {
      capture: true,
      passive: false,
    });
    return () => {
      flexEl.removeEventListener("scroll", handleScroll, true);
      flexEl.removeEventListener("wheel", handleWheel, true);
      queueTableScrollRef.current = () => false;
      pendingWheelDeltaRef.current = 0;
      expectedScrollTop = null;
      if (wheelFrameRef.current !== null) {
        cancelAnimationFrame(wheelFrameRef.current);
        wheelFrameRef.current = null;
      }
      if (settleTimer !== null) clearTimeout(settleTimer);
      deferredCellRenderStore.setScrolling(false);
    };
  }, [
    deferredCellRenderStore,
    flexRef,
    pendingWheelDeltaRef,
    queueTableScrollRef,
    rowHeight,
    tableKeyboardScrollRef,
    tableRef,
    wheelFrameRef,
  ]);
}
