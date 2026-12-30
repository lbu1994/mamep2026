import { menuItemHeight } from "@mamep2026/ui-theme/menu-theme";
import { useCallback, useRef, useState } from "react";
import { type DropdownProps } from "antd/es/dropdown";
import type { MenuProps } from "antd/es/menu";
import { type TableRef } from "antd/es/table";
import type { BatchReadHandle } from "@mamep2026/communication";
import type { RowId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import {
  useIsMobileLayout,
  useLayoutQuery,
  WIDE_LAYOUT_MEDIA_QUERY,
} from "../../../shared/layout/breakpoints";
import { type CellClipboardTarget } from "../editing/cell-clipboard";
import { useDeferredCellRenderStore } from "../shared/deferred-render";
import type { useTableContributions } from "./useTableContributions";

export function useTableControls(
  tableContributionsModel: ReturnType<typeof useTableContributions>,
) {
  const { sheetId } = tableContributionsModel;
  const setSheetRegisterRadix = useAppStore((s) => s.setSheetRegisterRadix);
  const setSheetColumnWidths = useAppStore((s) => s.setSheetColumnWidths);
  const persistedColWidths = useAppStore(
    (s) => s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.columnWidths ?? {},
  );
  // 本表列排列顺序（每表独立，随 workspace 持久化，IndexedDB 自动保存）；null=默认顺序。
  const columnOrder = useAppStore(
    (s) => s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.columnOrder ?? null,
  );
  const [readAllRunning, setReadAllRunning] = useState(false);
  // 全表读取运行态句柄与递增序号：取消/重新读取的竞态守卫——
  // 只有最新一次读取的 promise 落定才允许改运行态，过期 promise 不再清状态。
  const readAllHandleRef = useRef<BatchReadHandle | null>(null);
  const readAllSeqRef = useRef(0);
  const [menuRowId, setMenuRowId] = useState<RowId | null>(null);
  const [cellTarget, setCellTarget] = useState<CellClipboardTarget | null>(null);
  const openCellClipboard = useCallback((event: React.MouseEvent, target: CellClipboardTarget) => {
    event.preventDefault();
    setMenuRowId(null);
    setCellTarget(target);
  }, []);
  // 拖拽列宽（每表独立，随 workspace 持久化，IndexedDB 自动保存）：初始化取本表已保存宽度。
  // 拖拽过程仅改本地 state（拖拽帧级渲染只在本表内），mouseup 时一次性提交 store（触发自动保存）。
  // 不逐帧写 store：避免拖拽帧级 workspace 变更引发订阅者重渲染与调度器/保存副作用。
  const [colWidths, setColWidths] = useState<Record<string, number>>(persistedColWidths);
  // 最新列宽镜像：拖拽事件内同步更新（不经渲染），保证 mouseup 提交时拿到完整最终值。
  const colWidthsRef = useRef(colWidths);
  const isMobileLayout = useIsMobileLayout();
  const addressOptionHeight = menuItemHeight(isMobileLayout);
  const wideLayout = useLayoutQuery(WIDE_LAYOUT_MEDIA_QUERY);
  const largeText = useAppStore((s) => s.workspace.preferences.textSize === "large");
  const rowHeight = isMobileLayout ? 44 : wideLayout || largeText ? 45 : 39;
  const flexRef = useRef<HTMLDivElement | null>(null);
  const pendingFitRef = useRef(false);
  const tableMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const [openMenu, setOpenMenu] = useState<"table" | "communication" | null>(null);
  const [keyboardMenu, setKeyboardMenu] = useState(false);
  const [touchMenu, setTouchMenu] = useState(false);
  const menuInteraction = {
    trigger: touchMenu ? ["click"] : ["hover", "click"],
    transitionName: "",
    mouseEnterDelay: 0.08,
    mouseLeaveDelay: 0.3,
    autoFocus: keyboardMenu,
  } satisfies DropdownProps;
  const commandMenuProps = {
    triggerSubMenuAction: touchMenu ? "click" : "hover",
    motion: { motionLeave: false },
    getPopupContainer: (node) =>
      node.closest<HTMLElement>(".register-command-menu") ?? node.ownerDocument.body,
  } satisfies MenuProps;
  function changeCommandMenu(name: "table" | "communication", open: boolean) {
    // 上一个菜单延迟触发的收起，只能关闭它自己。
    setOpenMenu((current) => (open ? name : current === name ? null : current));
  }
  const csvInput = useRef<HTMLInputElement>(null);
  const [csvAction, setCsvAction] = useState<
    File | "import" | "export" | null
  >(null);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const tableRef = useRef<TableRef | null>(null);
  const tableKeyboardScrollRef = useRef(false);
  const pendingWheelDeltaRef = useRef(0);
  const wheelFrameRef = useRef<number | null>(null);
  const queueTableScrollRef = useRef<(delta: number) => boolean>(() => false);
  const deferredCellRenderStore = useDeferredCellRenderStore();

  return {
    addressOptionHeight,
    setTouchMenu,
    setKeyboardMenu,
    openMenu,
    setOpenMenu,
    menuInteraction,
    changeCommandMenu,
    commandMenuProps,
    tableMenuTriggerRef,
    readAllRunning,
    csvInput,
    csvAction,
    setCsvAction,
    adjustOpen,
    setAdjustOpen,
    tableRef,
    rowHeight,
    isMobileLayout,
    openCellClipboard,
    menuRowId,
    cellTarget,
    setMenuRowId,
    setCellTarget,
    flexRef,
    tableKeyboardScrollRef,
    deferredCellRenderStore,
    wheelFrameRef,
    pendingWheelDeltaRef,
    queueTableScrollRef,
    readAllSeqRef,
    setReadAllRunning,
    readAllHandleRef,
    colWidthsRef,
    setColWidths,
    setSheetColumnWidths,
    pendingFitRef,
    columnOrder,
    colWidths,
    setSheetRegisterRadix,
  };
}
