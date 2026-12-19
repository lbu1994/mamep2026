import { useCallback, useRef } from "react";
import type { DragEndEvent, DragMoveEvent } from "@dnd-kit/core";
import { useAppStore } from "../../../state/app-store";
import type { useTableContributions } from "./useTableContributions";
import type { useTableSearch } from "./useTableSearch";
import type { useTableControls } from "./useTableControls";

export function useRowDrag(
  tableSearchModel: ReturnType<typeof useTableSearch>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableControlsModel: ReturnType<typeof useTableControls>,
) {
  const { rows } = tableSearchModel;
  const { sheetId } = tableContributionsModel;
  const { flexRef } = tableControlsModel;
  const moveRowToIndex = useAppStore((s) => s.moveRowToIndex);

  /** dnd-kit 拖拽结束：语义同 arrayMove——把活动行移动到 over 行所在索引，经 store 落到领域层。 */
  const handleDragEnd = ({ active, over }: DragEndEvent): void => {
    stopDragScroll();
    if (active.id === over?.id) return;
    const overId = over?.id;
    if (overId === undefined) return;
    const activeIndex = rows.findIndex((r) => r.rowId === active.id);
    const overIndex = rows.findIndex((r) => r.rowId === overId);
    if (activeIndex === -1 || overIndex === -1) return;
    const activeRow = rows[activeIndex];
    if (activeRow === undefined) return;
    moveRowToIndex(sheetId, activeRow.rowId, overIndex);
  };

  // dnd-kit 自定义边缘自动滚动：antd 虚拟表的滚动容器 `.ant-table-tbody-virtual-holder`
  // 是 `overflow: hidden`，dnd-kit 的 getScrollableAncestors 正则（/(auto|scroll|overlay)/）
  // 不识别 hidden，因此拖拽到可视区上下边缘不会自动滚动。
  // 这里在 onDragMove 检测指针贴近边缘时，用 rAF 驱动 holder.scrollTop
  // （rc-table 监听原生 scroll 事件更新内层 translateY，已验证程序化 scrollTop 生效）。
  // 非虚拟模式无需处理：`.ant-table-body` 为 overflow:auto，dnd-kit 原生支持。
  const EDGE_SCROLL_ZONE = 36;
  const dragScrollRef = useRef<{ el: HTMLElement | null; raf: number | null }>({
    el: null,
    raf: null,
  });
  const stopDragScroll = useCallback((): void => {
    if (dragScrollRef.current.raf !== null) {
      cancelAnimationFrame(dragScrollRef.current.raf);
      dragScrollRef.current.raf = null;
    }
  }, []);
  const handleDragStart = useCallback((): void => {
    stopDragScroll();
    dragScrollRef.current.el =
      flexRef.current?.querySelector<HTMLElement>(".ant-table-tbody-virtual-holder") ?? null;
  }, [flexRef, stopDragScroll]);
  const handleDragMove = useCallback(
    ({ activatorEvent, delta }: DragMoveEvent): void => {
      const holder = dragScrollRef.current.el;
      if (holder === null || holder === undefined) return;
      const rect = holder.getBoundingClientRect();
      const startY = activatorEvent instanceof MouseEvent ? activatorEvent.clientY : 0;
      const clientY = startY + delta.y;
      let step = 0;
      if (clientY < rect.top + EDGE_SCROLL_ZONE) {
        step = -Math.max(1, (rect.top + EDGE_SCROLL_ZONE - clientY) / 4);
      } else if (clientY > rect.bottom - EDGE_SCROLL_ZONE) {
        step = Math.max(1, (clientY - (rect.bottom - EDGE_SCROLL_ZONE)) / 4);
      }
      if (step !== 0 && dragScrollRef.current.raf === null) {
        const tick = (): void => {
          holder.scrollTop += step;
          dragScrollRef.current.raf = requestAnimationFrame(tick);
        };
        dragScrollRef.current.raf = requestAnimationFrame(tick);
      } else if (step === 0) {
        stopDragScroll();
      }
    },
    [stopDragScroll],
  );
  const handleDragCancel = useCallback((): void => {
    stopDragScroll();
    dragScrollRef.current.el = null;
  }, [stopDragScroll]);

  return { handleDragStart, handleDragMove, handleDragEnd, handleDragCancel };
}
