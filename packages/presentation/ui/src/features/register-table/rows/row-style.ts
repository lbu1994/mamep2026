import type { RegisterRow, RowId } from "@mamep2026/domain";

/**
 * 行级 memo 的 <tr> props（性能优化）：`_record`/`_index`/`_selection`/`_colOrder` 经 onRow 注入，
 * 仅供 React.memo 比较器判断该行数据/位置/选中集合/列顺序是否变化，不渲染到 DOM。
 * 选中集合参与比较：选中变化时全行重渲染，刷新 rowSelection 复选框的事件闭包（避免陈旧闭包破坏多选）。
 * 列顺序签名参与比较：列拖拽排序后数据行必须同步重渲染（否则表头/数据错位）；
 * 列宽拖拽不改变签名，行仍可跳过渲染（保持列宽拖拽的帧级优化）。
 */
export interface MemoTableRowProps {
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  onContextMenu?: React.MouseEventHandler<HTMLElement>;
  _record: RegisterRow;
  _index: number;
  _selection: readonly RowId[];
  /** 当前列 key 顺序签名（列顺序变化时变化，强制数据行重渲染）。 */
  _colOrder: string;
}

/**
 * 行级 memo 的样式签名。
 *
 * antd 虚拟表会为同一行传入新的绝对定位样式；只比较对象引用会因每次 render
 * 都新建对象而失去 memo，忽略样式又会让重叠行停留在旧 `top`。这里比较样式值，
 * 既保留普通表的引用级优化，又能在虚拟滚动窗口变化时及时重绘行位置。
 */
export function memoRowStyleSignature(style: React.CSSProperties | undefined): string {
  return JSON.stringify(style ?? null);
}
