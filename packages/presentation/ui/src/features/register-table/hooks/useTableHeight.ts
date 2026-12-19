import { startTransition, useEffect, useState } from "react";
import { useAppStore } from "../../../state/app-store";
import type { useTableContributions } from "./useTableContributions";
import type { useTableSearch } from "./useTableSearch";
import type { useTableControls } from "./useTableControls";

export function useTableHeight(
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableControlsModel: ReturnType<typeof useTableControls>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const { sheetId } = tableContributionsModel;
  const { setOpenMenu, setAdjustOpen, flexRef } = tableControlsModel;
  const { tableReady } = tableSearchModel;
  useEffect(() => {
    // 直接订阅活动表变化，避免所有已挂载表的组件都因 activeSheetId 变化重渲染。
    return useAppStore.subscribe((state, previousState) => {
      if (
        previousState.activeSheetId !== state.activeSheetId &&
        state.activeSheetId !== null &&
        state.activeSheetId !== sheetId
      ) {
        setOpenMenu(null);
        setAdjustOpen(false);
      }
    });
  }, [setAdjustOpen, setOpenMenu, sheetId]);

  const [tableBodyHeight, setTableBodyHeight] = useState(0);
  // 虚拟滚动需要确定的可视高度：表格可视区 = Flex 高度 − 工具栏高度；
  // 用 ResizeObserver 监听窗口缩放/面板拖拽引起的尺寸变化。
  // 观察器在布局完成后也会交付初始尺寸，避免在表头提交时强制布局并同步重绘整表。
  useEffect(() => {
    const flexEl = flexRef.current;
    if (!tableReady || flexEl === null) return;
    const measure = (): void => {
      // 表体可视高度 = 容器底部 − 表头底部。antd Table 的 scroll.y 指「表体滚动区」高度
      // （表头固定在其上方），旧算法只减工具栏、未减表头（≈26px）与表格边框，导致 scroll.y 偏大
      // → 表体超出可视区，行数超一屏时最后一行被 .register-table-wrap 的 overflow:hidden 截断。
      // 这里直接测「表头底 → 容器底」间距，自动计入工具栏高度/表头高度/边框，无需硬编码。
      // 表头在非滚动模式下位于 .ant-table-content 内（.ant-table-thead），滚动模式下位于
      // .ant-table-header 内；两者底部一致，均可用。
      const header = flexEl.querySelector<HTMLElement>(".ant-table-header, .ant-table-thead");
      // 表头尚未挂载时无法得出正确表体高度。不得写入兜底值：旧兜底只减工具栏，会漏减
      // 摘要栏与表头（合计约 49px），首帧多渲染一行并被 overflow:hidden 截断。
      if (header === null || header === undefined) return;
      const flexRect = flexEl.getBoundingClientRect();
      const headerBottom = header.getBoundingClientRect().bottom;
      const next = Math.round(flexRect.top + flexEl.clientHeight - headerBottom);
      // 面板隐藏（display:none）时所有尺寸为 0：保持上次有效高度不重置，避免
      // scroll.y 在 0↔实际高 间切换导致 rc-table 重建全部行（含 dnd-kit useSortable，
      // 每次 Tab 切换重建 50 行 ≈ 1s 卡顿根因实测）。显示时高度不变 → React 跳过重渲染。
      // 已知限制：挂载即隐藏的表首显会补测一次（每表每会话一次 ~1s，根因是 useSortable 每行成本）。
      if (next <= 0) return;
      startTransition(() => setTableBodyHeight(next));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(flexEl);
    const toolbar = flexEl.querySelector(".table-toolbar");
    if (toolbar) ro.observe(toolbar);
    return () => ro.disconnect();
  }, [flexRef, tableReady]);

  return { tableBodyHeight };
}
