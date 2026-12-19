import { forwardRef, memo, useCallback, useId, useMemo } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { isVirtualRow } from "./tree-rows";
import { DeferredRowContext, useDeferredRowPlaceholder } from "../shared/deferred-render";
import { type RowContextProps, RowContext } from "./row-context";
import { type MemoTableRowProps, memoRowStyleSignature } from "./row-style";
import type { useTableSearch } from "../hooks/useTableSearch";
import type { useTableColumns } from "../columns/useTableColumns";

export function useTableRow(
  tableColumnsModel: ReturnType<typeof useTableColumns>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const { columns } = tableColumnsModel;
  const { virtualScrollingEnabled } = tableSearchModel;
  // 当前列 key 顺序签名：仅随「列顺序」变化（列宽拖拽不变），驱动数据行在排序后同步重渲染。
  const columnOrderSignature = columns.map((col) => String(col.key)).join(",");

  // 行级 memo（性能优化）：rc-table 的 BodyRow 通过 immutable mark 随表根重渲染，
  // 这里对 <tr> 做引用级 memo——单行数据变化时仅该行重渲染，其余行跳过整个子树 reconcile。
  // 比较器只比较数据型 props（_record/_index/className），忽略函数型 props 与 style：
  // （onRow 事件闭包每次新建，经 rowHandlersRef 始终指向最新处理器；style 每次新建对象引用，
  // 本表不设行样式，选中/悬停类经 className 按字符串值比较传递）。
  // 依赖与 columns useMemo 一致：任一外部渲染依赖变化时重建行组件，强制全行重渲染，避免陈旧内容。
  // 虚拟子行不注册 useSortable：不可拖拽（不在 SortableContext items 中），
  // 抓手出现时即注册可见行，允许在其余编辑控件恢复前排序。
  const MemoRow = useMemo(() => {
    const SortableRow = forwardRef<HTMLElement, MemoTableRowProps>(
      function SortableRow(props, ref) {
        const { _record, _index, _selection, _colOrder, ...rest } = props;
        void _index;
        void _selection;
        void _colOrder;
        const emptyId = useId();
        const {
          setNodeRef,
          setActivatorNodeRef,
          listeners,
          attributes,
          transform,
          transition,
          isDragging,
        } = useSortable({ id: _record?.rowId ?? emptyId, disabled: !_record });
        const setRefs = useCallback(
          (node: HTMLElement | null) => {
            setNodeRef(node);
            if (typeof ref === "function") ref(node);
            else if (ref) ref.current = node;
          },
          [ref, setNodeRef],
        );
        const contextValue = useMemo<RowContextProps>(
          () => ({
            ...(setActivatorNodeRef === undefined ? {} : { setActivatorNodeRef }),
            listeners,
          }),
          [setActivatorNodeRef, listeners],
        );
        const style: React.CSSProperties = {
          ...rest.style,
          transform: CSS.Translate.toString(transform),
          transition: transition,
          ...(isDragging ? { position: "relative", zIndex: 9999 } : {}),
        };
        return (
          <RowContext.Provider value={contextValue}>
            {virtualScrollingEnabled ? (
              <div
                {...rest}
                {...(_record ? attributes : {})}
                ref={setRefs}
                style={style}
                role="row"
                tabIndex={-1}
              />
            ) : (
              <tr
                {...rest}
                {...(_record ? attributes : {})}
                ref={setRefs}
                style={style}
                role="row"
                tabIndex={-1}
              />
            )}
          </RowContext.Provider>
        );
      },
    );
    SortableRow.displayName = "RegisterTableSortableRow";

    /** 虚拟子行：普通 <tr>，无 dnd-kit（不可拖拽），只读展示。 */
    const ChildRow = forwardRef<HTMLElement, MemoTableRowProps>(function ChildRow(props, ref) {
      const { _record, _index, _selection, _colOrder, ...rest } = props;
      void _record;
      void _index;
      void _selection;
      void _colOrder;
      const setRefs = (node: HTMLElement | null): void => {
        if (typeof ref === "function") ref(node);
        else if (ref !== null && ref !== undefined) ref.current = node;
      };
      return virtualScrollingEnabled ? (
        <div {...rest} ref={setRefs} role="row" tabIndex={-1} />
      ) : (
        <tr {...rest} ref={setRefs} role="row" tabIndex={-1} />
      );
    });
    ChildRow.displayName = "RegisterTableChildRow";

    const MemoizedTr = memo(
      forwardRef<HTMLElement, MemoTableRowProps>(function RegisterTableRow(props, ref) {
        const placeholder = useDeferredRowPlaceholder(
          props._record?.rowId ?? "__mamep_empty_row__",
        );
        return (
          <DeferredRowContext.Provider value={placeholder}>
            {isVirtualRow(props._record) ? (
              <ChildRow {...props} ref={ref} />
            ) : (
              <SortableRow {...props} ref={ref} />
            )}
          </DeferredRowContext.Provider>
        );
      }),
      (prev, next) =>
        prev._record === next._record &&
        prev._index === next._index &&
        // 选中集合变化时全行重渲染（刷新 rowSelection 复选框闭包，保证多选正确）。
        prev._selection === next._selection &&
        // 列顺序变化时全行重渲染（body 单元格顺序必须跟随表头；列宽拖拽不改变签名）。
        prev._colOrder === next._colOrder &&
        // 虚拟表会复用记录并改变绝对定位样式；必须比较值，不能比较对象引用。
        memoRowStyleSignature(prev.style) === memoRowStyleSignature(next.style) &&
        // 选中/悬停类通过 className（字符串按值比较）传递。
        prev.className === next.className,
    );
    MemoizedTr.displayName = "RegisterTableRow";
    return MemoizedTr;
  }, [virtualScrollingEnabled]);

  return { MemoRow, columnOrderSignature };
}
