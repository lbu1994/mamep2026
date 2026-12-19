import { useCallback, useMemo } from "react";
import type { DragEndEvent } from "@dnd-kit/core";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  KeyboardCode,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import { arrayMove, horizontalListSortingStrategy, SortableContext } from "@dnd-kit/sortable";
import { useAppStore } from "../../../state/app-store";
import type { useTableContributions } from "./useTableContributions";
import type { useColumnFit } from "../columns/useColumnFit";

export function useTableDrag(
  columnFitModel: ReturnType<typeof useColumnFit>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
) {
  const { baseColumns } = columnFitModel;
  const { sheetId } = tableContributionsModel;
  // ---- 列拖拽排序----
  // 水平方向排序；第一列（antd rowSelection Checkbox 列）在 HeaderCell 中按「无 id」判定禁拖。
  // 拖拽结束一次性写入本表 columnOrder（workspace 变更 → 自动保存 IndexedDB），与列宽同一持久化通道。
  const columnSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        // https://docs.dndkit.com/api-documentation/sensors/pointer#activation-constraints
        distance: 1,
      },
    }),
  );

  // 行拖拽（仅首列抓手激活）：显式列出 sensors 以追加 TouchSensor（dnd-kit 默认不含触摸），
  // 长按 250ms 激活——避免与横向滚动、长按行菜单（500ms）互相干扰。
  const rowSensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, {
      keyboardCodes: {
        start: [KeyboardCode.Enter],
        end: [KeyboardCode.Enter],
        cancel: [KeyboardCode.Esc],
      },
    }),
  );

  // 列默认顺序的 key（columnOrder 为 null 时使用；列集合固定，标题变化不影响 key 顺序）。
  const defaultColumnKeys = useMemo(() => baseColumns.map((col) => String(col.key)), [baseColumns]);

  /**
   * 列拖拽结束：arrayMove 语义——把活动列移动到 over 列所在索引（只在这 11 个业务列间排序）。
   * 事件期从 store 实时读取当前列序（useAppStore.getState() 恒为最新），避免基于陈旧顺序计算
   * arrayMove—— 实测：连续拖拽后「被拖列落错位 + 未拖列被连带移动」的根因正是
   * 闭包/ref 滞后一帧（每次都基于上一次拖拽前的顺序重排，覆盖掉前面的结果）。
   */
  const handleColumnDragEnd = useCallback(
    ({ active, over }: DragEndEvent): void => {
      const overId = over?.id;
      if (overId === undefined || active.id === overId) return;
      const state = useAppStore.getState();
      const sheet = state.workspace.sheets.find((sh) => sh.sheetId === sheetId);
      // Old workspaces can retain the removed Scale column in their saved order.
      const currentOrder = (sheet?.columnOrder ?? defaultColumnKeys).filter(
        (key) => key !== "scale" && key !== "drag",
      );
      const activeIndex = currentOrder.findIndex((key) => key === active.id);
      const overIndex = currentOrder.findIndex((key) => key === overId);
      if (activeIndex === -1 || overIndex === -1) return;
      state.setSheetColumnOrder(sheetId, arrayMove(currentOrder, activeIndex, overIndex));
    },
    [defaultColumnKeys, sheetId],
  );

  // ---- 列拖拽上下文归属 ----
  // 列拖拽 DndContext + SortableContext(列) 只包表头 thead，行级 MemoRow 使用外层行拖拽
  // context，避免两种拖拽互相吞事件。wrapper 保持引用稳定；SortableContext 渲染期从 store
  // 实时读取列序，onDragEnd 也只依赖稳定的 sheetId 并从 store 读取最新值。
  // 列拖拽 DndContext 位于 <table> 内（包 thead），其无障碍元素（HiddenText/LiveRegion 两个 div）
  // 若内联渲染会成为 <table> 的直接子元素（非法 HTML + React 嵌套警告，破坏 e2e「无 console 错误」）。
  // 故经 accessibility.container 用 portal 渲染到 table 外的容器（document.body 常驻、无需创建/清理）。
  /** 表头列拖拽包装（仅包 thead）：列拖拽 DndContext + SortableContext 的唯一归属处。 */
  const ColumnDragHeader = useMemo(() => {
    const HeaderWrapper = (
      props: React.ThHTMLAttributes<HTMLTableSectionElement>,
    ): React.ReactNode => {
      // 渲染期实时读取 store（zustand getState 恒为最新已提交状态），与当前渲染列序保持一致。
      const state = useAppStore.getState();
      const sheet = state.workspace.sheets.find((sh) => sh.sheetId === sheetId);
      const columnKeys = (sheet?.columnOrder ?? defaultColumnKeys).filter(
        (key) => key !== "scale" && key !== "drag",
      );
      return (
        <DndContext
          sensors={columnSensors}
          modifiers={[restrictToHorizontalAxis]}
          onDragEnd={handleColumnDragEnd}
          collisionDetection={closestCenter}
          accessibility={{ container: document.body }}
        >
          <SortableContext items={columnKeys} strategy={horizontalListSortingStrategy}>
            <thead {...props} />
          </SortableContext>
        </DndContext>
      );
    };
    return HeaderWrapper;
  }, [sheetId, columnSensors, defaultColumnKeys, handleColumnDragEnd]);

  return { ColumnDragHeader, rowSensors };
}
