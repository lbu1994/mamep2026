import { useCallback, useRef } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ResizeHeaderCellProps } from "../../columns/header-resize";

/**
 * 表头单元格（列宽手柄 + 列拖拽排序）。
 * - 列宽：经 onHeaderCell 透传 width/onResize/onResizeEnd，仅「有默认宽且非固定宽」的可调列渲染 east 手柄。
 * - 列拖拽：useSortable 绑到整个 th（attributes/listeners），水平方向排序；
 *   rowSelection 列（id 为 undefined）用 disabled 对象形式只禁拖动、仍可作其他列排序的放置边界。
 * - 交互边界：east 手柄 mousedown 已 stopPropagation/preventDefault → 拖手柄只调宽、不排序；
 *   拖 th 其余区域 → 排序、不调宽。两者互不干扰。
 * - 拖拽跟随/让位：水平 transform + transition（与行拖拽 MemoRow 同款）；拖完 transform 归零恢复。
 */
export function HeaderCell(props: ResizeHeaderCellProps): React.ReactNode {
  const {
    onResize,
    onResizeEnd,
    width,
    "data-column-key": id,
    children,
    className,
    style,
    ...restProps
  } = props;
  const thRef = useRef<HTMLTableCellElement>(null);
  const dragDisabled = id === undefined;
  const { attributes, listeners, setNodeRef, isDragging, transform, transition } = useSortable({
    id: id ?? "__mamep_selection_column__",
    // 只禁拖动（selection 列不可被拖走，仍可作为其他列排序的放置边界）；其余列默认可拖。
    ...(dragDisabled ? { disabled: { draggable: true, droppable: false } } : {}),
  });
  // dnd-kit attributes 会覆盖 th 语义（role="button" + tabIndex=0 可聚焦），这会破坏
  // 表格语义（如 getByRole("button", {name:"Read"}) 会把表头误匹配成按钮）并干扰 Tab 焦点序列，
  // 故只应用 aria-* 描述属性，跳过 role/tabIndex（与行级 MemoRow 用显式 role="row" 覆盖同理）。
  const { role: _dragRole, tabIndex: _dragTabIndex, ...sortableAttributes } = attributes;
  void _dragRole;
  void _dragTabIndex;
  // 合并 dnd-kit 的 setNodeRef 与列宽基准 thRef（拖拽中的 th 同时被 dnd-kit 与列宽回调使用）。
  const setRefs = useCallback(
    (node: HTMLTableCellElement | null) => {
      setNodeRef(node);
      thRef.current = node;
    },
    [setNodeRef],
  );

  const handleMouseDown = (event: React.MouseEvent<HTMLSpanElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    if (onResize === undefined) return;
    const startClientX = event.clientX;
    // 拖拽基准 = 拖拽开始时刻表头单元格的实际渲染宽度（border-box，含边框）。
    const startWidth = thRef.current?.offsetWidth ?? width ?? 0;
    const handleMouseMove = (moveEvent: MouseEvent): void => {
      onResize(moveEvent, {
        size: {
          width: startWidth + (moveEvent.clientX - startClientX),
          height: 0,
        },
      });
    };
    const handleMouseUp = (): void => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      // 拖拽结束提交最终列宽（持久化一次；本地 state 已在最后一次 mousemove 镜像到 ref）。
      onResizeEnd?.();
    };
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  const resizable = onResize !== undefined && width !== undefined;
  // 拖拽中的列跟随/让位（水平 transform）；selection 列不参与拖拽、不显示移动光标。
  const thStyle: React.CSSProperties = {
    ...style,
    ...(dragDisabled ? {} : { cursor: "move" }),
    transform: CSS.Translate.toString(transform),
    transition,
    ...(isDragging ? { position: "relative", zIndex: 9999, userSelect: "none" } : {}),
  };
  const thClassName =
    className === undefined
      ? resizable
        ? "react-resizable"
        : undefined
      : className + (resizable ? " react-resizable" : "");

  return (
    <th
      ref={setRefs}
      data-column-key={id}
      {...restProps}
      className={thClassName}
      style={thStyle}
      {...(dragDisabled ? {} : sortableAttributes)}
      {...(dragDisabled ? {} : listeners)}
      {...(restProps.onKeyDown ? { onKeyDown: restProps.onKeyDown } : {})}
    >
      {children}
      {resizable ? (
        <span
          className="react-resizable-handle"
          onMouseDown={handleMouseDown}
          // 关键：dnd-kit PointerSensor 的激活监听 pointerdown（绑在 th 上），
          // 只阻止 mousedown 会让手柄按下+大幅移动时把「列拖拽」也触发（列被误拖走）。
          // 手柄必须同时阻止 pointerdown 冒泡，列宽拖拽才与列排序完全隔离。
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        />
      ) : null}
    </th>
  );
}
