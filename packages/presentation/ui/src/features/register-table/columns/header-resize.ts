// ---- 表头拖拽列宽----
// 通过 Table components.header.cell 自定义表头单元格；width/onResize 经 column.onHeaderCell 透传。
// east 手柄使用 mousedown 记录起点与当前渲染宽度，document 级 mousemove/mouseup 计算增量，
// 不依赖第三方拖拽组件。
// 备注列默认填充剩余空间。自动适配后可继续手动调整数据列。
// 以下行号与操作列只参与自动适配，不提供手动拖宽手柄。
export const FIXED_WIDTH_COLUMNS = new Set<string>(["no", "wp", "read", "write"]);

export interface ResizeCallbackData {
  size: { width: number; height: number };
}

export interface ResizeHeaderCellProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  /** 列配置宽度（px）。 */
  width?: number;
  /** 拖拽回调：由 onHeaderCell 透传（非 antd 标准 ColumnType 属性，仅自定义 header cell 消费）。 */
  onResize?: (event: MouseEvent, data: ResizeCallbackData) => void;
  /** 拖拽结束回调（mouseup）：一次性提交最终列宽（持久化），避免拖拽帧级写 store。 */
  onResizeEnd?: () => void;
  /** 列唯一 key（列拖拽 useSortable id）。antd rowSelection 列没有该字段 → 判定为不可拖拽列。 */
  "data-column-key"?: string;
}
