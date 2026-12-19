import type { SheetId } from "@mamep2026/domain";

export interface RegisterTableProps {
  sheetId: SheetId;
  /** 生产启动时先提交工具栏，下一帧挂载表体；组件单测默认即时挂载。 */
  deferBody?: boolean;
}

/**
 * 虚拟滚动启用阈值：默认工作区为 50 行，若沿用 500 行阈值会在启动时一次性提交
 * 全部可编辑单元格，形成数百毫秒 Long Task。20 行以上统一虚拟渲染；小表仍走普通表格。
 */
export const VIRTUAL_SCROLL_THRESHOLD = 20;

/** 直接使用组件（含单测）保持原 500 行阈值；生产启动由 MamepApp 显式启用 20 行阈值。 */
export const DIRECT_RENDER_VIRTUAL_THRESHOLD = 500;

/**
 * 虚拟表首次提交时的保守表体高度（px）：scroll.y 必须为数字。先只挂载约 8 行，
 * 首帧后 ResizeObserver 再校正到真实高度，避免启动时一次创建整屏可编辑单元格。
 */
export const FALLBACK_VIRTUAL_HEIGHT = 240;

export const GRIP_COLUMN_WIDTH = 44;

/** antd Table 未在公开类型暴露但 virtual 模式运行时透传的 props（见 InternalTable virtualProps）。 */
export interface RegisterTableVirtualProps {
  /** 虚拟滚动固定行高。 */
  listItemHeight?: number;
  /** 表格在 Flex 中占满剩余空间（虚拟滚动需要高度受限）。 */
  style?: React.CSSProperties;
}
