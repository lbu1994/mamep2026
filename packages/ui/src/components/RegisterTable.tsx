import {
  createContext,
  forwardRef,
  lazy,
  memo,
  Suspense,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { App as AntApp } from "antd";
import Button from "antd/es/button";
import Checkbox from "antd/es/checkbox";
import Dropdown, { type DropdownProps } from "antd/es/dropdown";
import Empty from "antd/es/empty";
import Flex from "antd/es/flex";
import Input from "antd/es/input";
import { UnixTimestampInput } from "./UnixTimestampInput";
import type { InputRef } from "antd/es/input";
import type { MenuProps } from "antd/es/menu";
import type {
  BaseOptionType,
  DefaultOptionType,
  SelectProps,
} from "antd/es/select";
import Switch from "antd/es/switch";
import Table, { type TableRef } from "antd/es/table";
import Tooltip, { type TooltipProps } from "antd/es/tooltip";
import Typography from "antd/es/typography";
import {
  ApiOutlined,
  CheckOutlined,
  CloseOutlined,
  ColumnWidthOutlined,
  DownOutlined,
  HolderOutlined,
  ImportOutlined,
  ExportOutlined,
  LoadingOutlined,
  PlusOutlined,
  RedoOutlined,
  ReloadOutlined,
  SearchOutlined,
  ControlOutlined,
  NumberOutlined,
  CheckCircleOutlined,
  StopOutlined,
  TableOutlined,
  SwapOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import type { DragEndEvent, DragMoveEvent } from "@dnd-kit/core";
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
import type { SyntheticListenerMap } from "@dnd-kit/core/dist/hooks/utilities";
import {
  restrictToHorizontalAxis,
  restrictToVerticalAxis,
} from "@dnd-kit/modifiers";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ColumnType, ColumnsType } from "antd/es/table";
import type { BatchReadHandle } from "@mamep2026/communication";
import type {
  DataType,
  MamepError,
  ReadVerifySettings,
  RegisterRadix,
  RegisterRow,
  RowId,
  SheetId,
  SheetType,
} from "@mamep2026/domain";
import {
  coreTableTypeMeta,
  defaultConfig,
  sheetTypeWritable,
} from "@mamep2026/domain";
import {
  formatRegisterAddress,
  isUnixTimestampType,
} from "@mamep2026/data-conversion";
import { applyColumnOrder, rowDataTypeError } from "@mamep2026/register-table";
import {
  combineRadixScale,
  dataTypeLabelKey,
  RADIX_LABEL_KEYS,
  RADIX_OPTIONS,
  registerTypeCaption,
} from "../type-split";
import {
  buildTreeRows,
  isVirtualBitRow,
  isVirtualChildRow,
  isVirtualRow,
  type VirtualBitRow,
  type VirtualChildRow,
} from "../tree-rows";
import { searchRegisterRows } from "../register-search";
import { useAppStore } from "../app-store";
import {
  useIsMobileLayout,
  useLayoutQuery,
  WIDE_LAYOUT_MEDIA_QUERY,
} from "../layout/breakpoints";
import { useAfterFirstPaint } from "../after-first-paint";
import { scheduleAfterInput } from "../defer-user-commit";
import { markUiStartup } from "../startup-marks";
import type { RowFailure, RowSuccess } from "../row-result";
import { computeNoColumnWidth } from "../no-column-width";
import { usePluginContributions } from "../plugin/use-contributions";
import type {
  AddressTransformContribution,
  DataTypeContribution,
  TableTypeContribution,
  ToolbarActionContribution,
} from "../plugin/plugin-registries";
import { fitRegisterColumns } from "./fit-register-columns";
import { clampColumnWidth } from "./column-resize";
import { traceUnavailableReason } from "../trace-availability";
import { buildRowMenuItems, type RowMenuActions } from "./RegisterRowMenu";
import { ReadAllResultMessage } from "./ReadAllResultMessage";
import { hasPlatformCapability } from "../host-contracts";
import { CellClipboardContext, type CellClipboardTarget } from "./cell-clipboard";
import { RegisterTypePicker } from "./RegisterTypePicker";
import { AllowedTypeOptionsContext } from "./allowed-type-options";
import { HiddenTypeOptionsContext } from "./hidden-type-options";
import { TruncatedText } from "./TruncatedText";
import {
  isAnyModalOpen,
  isArrowNavigationBlocked,
  isTextInputTarget,
} from "../keyboard/guards";
import { matchesShortcut, tableShortcut } from "../keyboard/shortcuts";
import { readRowById, writeRowById } from "../row-io";
import {
  requestRouteForSheet,
  requestRouteForToolbarAction,
  sheetRouteError,
} from "../request-route";
import { runPluginToolbarAction } from "../plugin-toolbar-actions";
import { isCommunicationAvailable } from "../communication-gate";

/** Select 用于单元格类型编辑与工具栏高级配置，首帧后按需加载，避免进入 modulepreload。 */
// React.lazy 的类型擦除泛型值类型；在加载边界恢复所需的 Select 调用签名。
type DeferredSelectComponent = <
  ValueType = string | number,
  OptionType extends BaseOptionType | DefaultOptionType = DefaultOptionType,
>(
  props: SelectProps<ValueType, OptionType>,
) => React.ReactNode;
const Select = lazy(
  () => import("antd/es/select"),
) as unknown as DeferredSelectComponent;
const AddressAdjustModal = lazy(() => import("antd/es/modal"));
function CommandLabel({ text, detail }: { text: string; detail: string }) {
  return (
    <span className="register-command-label">
      <span>{text}</span>
      <span className="register-command-detail">{detail}</span>
    </span>
  );
}

const TransformNumberInput = lazy(() => import("antd/es/input-number"));
const MobileNativeSelectContext = createContext(false);

const SLAVE_ADDRESS_OPTIONS = Array.from({ length: 256 }, (_, value) => ({
  value,
  label: String(value),
  title: "",
}));

type TableTranslation = Pick<ReturnType<typeof useTranslation>, "t" | "i18n">;
const TableTranslationContext = createContext<TableTranslation | null>(null);

/** Share one language subscription across the virtual table's cells. */
function useTableTranslation(): TableTranslation {
  const translation = useContext(TableTranslationContext);
  if (translation === null)
    throw new Error("Register table translation provider missing");
  return translation;
}

interface DeferredCellRenderStore {
  getSnapshot(): DeferredCellRenderSnapshot;
  subscribe(listener: () => void): () => void;
  setDeferred(deferred: boolean): void;
  setDeferredForRender(deferred: boolean): void;
  setScrolling(scrolling: boolean): void;
  setScrollingForRender(scrolling: boolean): void;
}

interface DeferredCellRenderSnapshot {
  deferred: boolean;
  scrolling: boolean;
  version: number;
}

function createDeferredCellRenderStore(
  initiallyScrolling = false,
): DeferredCellRenderStore {
  let snapshot: DeferredCellRenderSnapshot = {
    deferred: false,
    scrolling: initiallyScrolling,
    version: 0,
  };
  const listeners = new Set<() => void>();
  let notifyGeneration = 0;
  let pendingNotifications: Array<() => void> = [];
  const notifyInBatches = (generation: number): void => {
    if (generation !== notifyGeneration) return;
    const batch = pendingNotifications.splice(0, 1);
    for (const listener of batch) {
      if (listeners.has(listener)) listener();
    }
    if (pendingNotifications.length > 0) {
      setTimeout(() => notifyInBatches(generation), 0);
    }
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setDeferred: (next) => {
      if (snapshot.deferred === next) return;
      snapshot = {
        ...snapshot,
        deferred: next,
        version: snapshot.version + 1,
      };
      if (next) {
        for (const listener of listeners) listener();
        return;
      }
      // Notify one row per task so restoring controls does not commit the full window at once.
      notifyGeneration += 1;
      pendingNotifications = [...listeners];
      setTimeout(() => notifyInBatches(notifyGeneration), 0);
    },
    setDeferredForRender: (next) => {
      if (snapshot.deferred === next) return;
      snapshot = {
        ...snapshot,
        deferred: next,
        version: snapshot.version + 1,
      };
    },
    setScrolling: (next) => {
      if (snapshot.scrolling === next) return;
      snapshot = { ...snapshot, scrolling: next };
      if (next) {
        for (const listener of listeners) listener();
        return;
      }
      // Ready rows return a stable snapshot and ignore this notification.
      // New rows restore all their cells together after scrolling stops.
      notifyGeneration += 1;
      pendingNotifications = [...listeners];
      setTimeout(() => notifyInBatches(notifyGeneration), 0);
    },
    setScrollingForRender: (next) => {
      if (snapshot.scrolling === next) return;
      snapshot = { ...snapshot, scrolling: next };
    },
  };
}

const DeferredCellRenderContext = createContext<DeferredCellRenderStore | null>(
  null,
);
const fallbackDeferredCellRenderStore = createDeferredCellRenderStore();

function useDeferredCellRenderStore(): DeferredCellRenderStore {
  return (
    useContext(DeferredCellRenderContext) ?? fallbackDeferredCellRenderStore
  );
}

function DeferredCellRenderProvider({
  children,
  deferStartup,
}: {
  children: React.ReactNode;
  deferStartup: boolean;
}): React.ReactNode {
  const [store] = useState(() => createDeferredCellRenderStore(deferStartup));
  const importReplacementPending = useAppStore(
    (state) =>
      state.workspaceImportDraft !== null &&
      state.workspace === state.workspaceImportDraft.workspace,
  );
  // 工作区导入替换时先使用轻量快照；草稿关闭后分批恢复真实单元格控件。
  if (importReplacementPending) store.setDeferredForRender(true);
  useEffect(() => {
    if (!importReplacementPending) store.setDeferred(false);
  }, [importReplacementPending, store]);
  return (
    <DeferredCellRenderContext.Provider value={store}>
      {children}
    </DeferredCellRenderContext.Provider>
  );
}

function scatterDelayMs(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) | 0;
  }
  return (Math.abs(hash) % 192) * 2;
}

const DeferredRowContext = createContext(false);

/** Subscribe once per row so its cells enter the interactive state together. */
function useDeferredRowPlaceholder(key: string): boolean {
  const store = useDeferredCellRenderStore();
  const [settledRow, setSettledRow] = useState(() => {
    const { deferred, scrolling, version } = store.getSnapshot();
    return { key, version: deferred || scrolling ? -1 : version };
  });
  const getPendingSnapshot = useCallback(() => {
    const snapshot = store.getSnapshot();
    // Ready rows ignore scroll notifications; an import version still invalidates them.
    return !snapshot.deferred &&
      settledRow.key === key &&
      settledRow.version === snapshot.version
      ? null
      : snapshot;
  }, [key, settledRow, store]);
  const pending = useSyncExternalStore(
    store.subscribe,
    getPendingSnapshot,
    getPendingSnapshot,
  );
  useEffect(() => {
    if (pending === null || pending.deferred || pending.scrolling) return;
    const timer = setTimeout(() => {
      const current = store.getSnapshot();
      // A new wheel event or import can supersede this scheduled upgrade.
      if (
        current.deferred ||
        current.scrolling ||
        current.version !== pending.version
      )
        return;
      setSettledRow({ key, version: pending.version });
    }, scatterDelayMs(key));
    return () => clearTimeout(timer);
  }, [key, pending, store]);
  return pending !== null;
}

function useDeferredCellPlaceholder(): boolean {
  return useContext(DeferredRowContext);
}

/** 工作区导入替换及滚动窗口扩充期间的轻量单元格占位。 */
function DeferredCellPlaceholder({
  children,
  className,
}: {
  children?: React.ReactNode;
  className?: string;
}): React.ReactNode {
  return (
    <span
      className={`register-table__virtual-placeholder${
        className === undefined ? "" : ` ${className}`
      }`}
      aria-hidden
    >
      {children}
    </span>
  );
}

interface NativeSelectOption {
  value: string | number;
  label: React.ReactNode;
  disabled: boolean;
  title?: string;
}

function nativeSelectOptions(value: unknown): NativeSelectOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate): NativeSelectOption[] => {
    if (candidate === null || typeof candidate !== "object") return [];
    const option = candidate as Record<string, unknown>;
    if (Array.isArray(option.options)) {
      return nativeSelectOptions(option.options);
    }
    if (typeof option.value !== "string" && typeof option.value !== "number") {
      return [];
    }
    const label =
      typeof option.label === "string" || typeof option.label === "number"
        ? option.label
        : String(option.value);
    return [
      {
        value: option.value,
        label,
        disabled: option.disabled === true,
        ...(typeof option.title === "string" ? { title: option.title } : {}),
      },
    ];
  });
}

function MobileNativeSelect<
  ValueType extends string | number = string | number,
  OptionType extends BaseOptionType | DefaultOptionType = DefaultOptionType,
>(props: SelectProps<ValueType, OptionType>): React.ReactNode {
  const options = nativeSelectOptions(props.options);
  return (
    <select
      className="register-table__native-select"
      style={props.style}
      value={props.value === undefined ? "" : String(props.value)}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      aria-invalid={props.status === "error" ? true : undefined}
      onChange={(event) => {
        const selected = options.find(
          (option) => String(option.value) === event.currentTarget.value,
        );
        props.onChange?.(selected?.value as ValueType);
      }}
    >
      {props.value !== undefined &&
      !options.some(
        (option) => String(option.value) === String(props.value),
      ) ? (
        <option value={String(props.value)} disabled hidden>
          {String(props.value)}
        </option>
      ) : null}
      {options.map((option) => (
        <option
          key={String(option.value)}
          value={String(option.value)}
          disabled={option.disabled}
          title={option.title}
        >
          {option.label}
        </option>
      ))}
    </select>
  );
}

function DeferredSelect<
  ValueType extends string | number = string | number,
  OptionType extends BaseOptionType | DefaultOptionType = DefaultOptionType,
>(props: SelectProps<ValueType, OptionType>): React.ReactNode {
  const ariaLabel = props["aria-label"];
  const useNativeSelect = useContext(MobileNativeSelectContext);
  if (useNativeSelect) {
    return <MobileNativeSelect {...props} />;
  }
  return (
    <Suspense
      fallback={
        <span
          className="register-table__deferred-control"
          {...(typeof ariaLabel === "string"
            ? { "aria-label": ariaLabel }
            : {})}
        />
      }
    >
      <Select {...props} />
    </Suspense>
  );
}

/** 写后回读配置选项（PRD §6.5.12）：Select value ↔ ReadVerifySettings。 */
type WriteVerifyOptionValue = "off" | "immediate" | "100" | "200" | "500";

const WRITE_VERIFY_OPTIONS: Array<{
  value: WriteVerifyOptionValue;
  settings: ReadVerifySettings;
}> = [
  { value: "off", settings: { mode: "off", delayMs: null } },
  { value: "immediate", settings: { mode: "immediate", delayMs: null } },
  { value: "100", settings: { mode: "delayed", delayMs: 100 } },
  { value: "200", settings: { mode: "delayed", delayMs: 200 } },
  { value: "500", settings: { mode: "delayed", delayMs: 500 } },
];

function writeVerifyToValue(
  settings: ReadVerifySettings,
): WriteVerifyOptionValue {
  if (settings.mode === "off") return "off";
  if (settings.mode === "immediate") return "immediate";
  return String(settings.delayMs) as WriteVerifyOptionValue;
}

function writeVerifyOptionLabel(value: WriteVerifyOptionValue): string {
  if (value === "off") return "table.writeVerifyOff";
  if (value === "immediate") return "table.writeVerifyOn";
  return "table.writeVerifyOnDelay";
}

function writeVerifyOptionMs(value: WriteVerifyOptionValue): number | null {
  return value === "100" || value === "200" || value === "500"
    ? Number(value)
    : null;
}

// ---- 可编辑单元格（antd 可编辑单元格模式）----
// 非编辑态：值以无边框文本显示（hover 出现边框提示可编辑），点击或 Enter/Space 进入编辑；
// 编辑态：`Input variant="filled"` 自动聚焦，Enter 或失焦提交。
// 草稿保存在组件本地（短暂态），提交后才写 store——不依赖行内长存状态，
// 虚拟滚动下离屏行卸载不丢已提交值；列级 memo 只传本列最小 props，
// 组件内部 editing/草稿状态不影响行级 MemoRow 的引用比较（P2 优化保持不变）。

interface EditableCellValueProps {
  timestampRegisterCount?: number | undefined;
  /** Subscribe to equal-value reads only while editing this row. */
  readRowId?: RowId | undefined;
  /** 单元格值：非编辑态显示；进入编辑态时作为初始草稿。 */
  value: string;
  /** 稳定列身份：供跨语言测试和自动化定位，不随显示文案变化。 */
  columnKey: EditableCellColumnKey;
  /** 编辑态 Input 与非编辑态按钮共用 aria-label（两状态互斥，getByLabel 不会重复匹配）。 */
  ariaLabel: string;
  /** 校验错误：非编辑态错误样式 + Tooltip，编辑态 Input error 状态。 */
  error?: boolean;
  /** 错误提示文案（error 时 Tooltip 内容）。 */
  errorTip?: string;
  /** 非编辑态值右侧的附加节点（如 Data 列状态点）；编辑态不显示。 */
  trailing?: React.ReactNode;
  /** 只读（位明细行）：禁用进入编辑，仅展示文本。 */
  disabled?: boolean;
  /** 提交回调（Enter/失焦）：参数为最终草稿；草稿未变时不调用。 */
  onCommit: (value: string) => void;
}

function EditableCellValue({
  timestampRegisterCount,
  value,
  readRowId,
  columnKey,
  ariaLabel,
  error = false,
  errorTip,
  trailing,
  disabled = false,
  onCommit,
}: EditableCellValueProps): React.ReactNode {
  const openClipboard = useContext(CellClipboardContext);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [optimisticValue, setOptimisticValue] = useState<{
    value: string;
    baseValue: string;
  } | null>(null);
  const readCompletion = useAppStore((state) =>
    (editing || optimisticValue !== null) && readRowId !== undefined
      ? state.rowReadCompletions[readRowId]
      : undefined,
  );
  const inputRef = useRef<InputRef>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // 防重入：Enter 提交后输入框卸载可能再触发 blur，用 ref 跳过重复提交。
  const editingRef = useRef(false);
  /** Enter 提交后恢复单元格焦点；失焦提交不反向抢回用户刚点击的目标。 */
  const restoreFocusRef = useRef(false);
  // 同步追踪最新草稿：onChange 的 setState 是异步重渲染，若在渲染完成前提交
  // （如自动化 fill+立即 Enter / 用户快速输入），commit 闭包读到旧 draft 会误判
  // "未修改"而跳过提交（real e2e 发现）。commit 改读 ref 根治。
  const draftRef = useRef(value);
  const externalRevision = useRef(0);
  const committedRead = useRef({ value, readCompletion });
  const [previousRead, setPreviousRead] = useState({ value, readCompletion });
  if (
    columnKey === "data" &&
    (previousRead.value !== value ||
      previousRead.readCompletion !== readCompletion)
  ) {
    // Reconcile before rendering the input, including equal-value reads.
    setPreviousRead({ value, readCompletion });
    if (previousRead.value !== value || readCompletion !== undefined) {
      setDraft(value);
      setOptimisticValue(null);
    }
  }
  useLayoutEffect(() => {
    if (columnKey !== "data") return;
    // Device reads replace the active draft and invalidate a queued local commit.
    if (
      committedRead.current.value !== value ||
      (readCompletion !== undefined &&
        committedRead.current.readCompletion !== readCompletion)
    ) {
      externalRevision.current += 1;
      draftRef.current = value;
    }
    committedRead.current = { value, readCompletion };
  }, [columnKey, value, readCompletion]);
  useEffect(() => () => {
    externalRevision.current += 1;
  }, []);
  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);

  useEffect(() => {
    if (editing) {
      // 虚拟行进入编辑时不得通过 focus 隐式滚动容器；否则会触发滚动轻量窗口，
      // 正在挂载的输入框被卸载，快速点击+输入会丢失编辑态。
      inputRef.current?.focus({ preventScroll: true });
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      wrapperRef.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  // Store 一旦给出新值（本地提交已落库，或设备回读覆盖），立即撤销显示镜像。
  useEffect(() => {
    if (optimisticValue === null || value === optimisticValue.baseValue) {
      return;
    }
    const timer = window.setTimeout(() => setOptimisticValue(null), 0);
    return () => window.clearTimeout(timer);
  }, [optimisticValue, value]);

  const startEdit = (): void => {
    // 进入编辑时以当前显示值初始化草稿。
    setOptimisticValue(null);
    setDraft(value);
    draftRef.current = value;
    // 同步置编辑态标记：useEffect 更新是异步的（浏览器在渲染提交后才运行 effect），
    // 若在 effect 运行前立即提交（自动化 click+fill+Enter / 用户快速操作），commit 会
    // 因 editingRef 仍为 false 提前 return 而丢弃输入（real e2e 竞态，
    // 与 draftRef 同类）。同步更新根治。
    editingRef.current = true;
    setEditing(true);
  };

  const commit = (restoreFocus = false): void => {
    if (!editingRef.current) return;
    editingRef.current = false;
    if (restoreFocus) restoreFocusRef.current = true;
    const nextValue = draftRef.current;
    const readAtCommit =
      readRowId === undefined
        ? undefined
        : useAppStore.getState().rowReadCompletions[readRowId];
    // 先同步结束编辑并显示提交值，让 1000 行表的可见单元格立即反馈；
    // Store/自动保存/轮询目标更新随后在独立任务执行，不阻塞 Enter 的下一帧。
    flushSync(() => {
      if (nextValue !== value) {
        setOptimisticValue({ value: nextValue, baseValue: value });
      }
      setEditing(false);
    });
    // 草稿未变不提交：避免无谓的 store 更新与自动保存。
    if (nextValue === value) return;
    // Store 提交放到下一宏任务：Enter 事件只负责结束编辑并绘制乐观值，避免 1000 行
    // 表格的级联更新挤入 Event Timing；后续用户点击发生在新的任务，可读到已提交值。
    const revision = externalRevision.current;
    window.setTimeout(() => {
      const latestRead =
        readRowId === undefined
          ? undefined
          : useAppStore.getState().rowReadCompletions[readRowId];
      if (revision === externalRevision.current && latestRead === readAtCommit) {
        onCommit(nextValue);
        setOptimisticValue(null);
      }
    }, 0);
  };

  const displayedValue =
    optimisticValue !== null && value === optimisticValue.baseValue
      ? optimisticValue.value
      : value;

  const onContextMenu = (event: React.MouseEvent) => {
    const text = editingRef.current ? draftRef.current : displayedValue;
    const replace = (next: string) => {
      // Supersede any pending blur commit from opening the menu.
      externalRevision.current++;
      editingRef.current = false;
      setEditing(false);
      setOptimisticValue(null);
      onCommit(next);
    };
    openClipboard(event, {
      text,
      canClear: !disabled,
      ...(disabled ? {} : { replace }),
    });
  };

  if (editing) {
    if (timestampRegisterCount !== undefined) {
      return (
        <div onContextMenu={onContextMenu}>
          <UnixTimestampInput
            value={draft}
            registerCount={timestampRegisterCount}
            ariaLabel={ariaLabel}
            error={error}
            onChange={(text) => {
              setDraft(text);
              draftRef.current = text;
            }}
            onCommit={commit}
          />
        </div>
      );
    }
    return (
      <Input
        ref={inputRef}
        onContextMenu={onContextMenu}
        size="small"
        variant="filled"
        style={{ width: "100%" }}
        value={draft}
        data-register-cell={columnKey}
        aria-label={ariaLabel}
        {...(error ? { status: "error" as const } : {})}
        onChange={(e) => {
          setDraft(e.target.value);
          draftRef.current = e.target.value;
        }}
        onPressEnter={() => commit(true)}
        onBlur={() => commit(false)}
      />
    );
  }

  const wrap = (
    <div
      ref={wrapperRef}
      onContextMenu={onContextMenu}
      className={
        "register-table__editable-cell-value-wrap" +
        (error ? " register-table__editable-cell-value-wrap--error" : "") +
        (disabled ? " register-table__editable-cell-value-wrap--readonly" : "")
      }
      {...(disabled
        ? {}
        : {
            role: "button",
            tabIndex: 0,
            onClick: startEdit,
            onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                startEdit();
              }
            },
          })}
      aria-label={ariaLabel}
      data-register-cell={columnKey}
      data-committed-value={value}
    >
      <span className="register-table__editable-cell-value-wrap__text">
        {displayedValue}
      </span>
      {trailing}
    </div>
  );
  return error && errorTip !== undefined ? (
    <Tooltip title={errorTip}>{wrap}</Tooltip>
  ) : (
    wrap
  );
}

// ---- 列级 memo 单元格（性能优化，P2）----
// 每个单元格组件只接收该列渲染所需的最小数据字段，actions 从 store 取（引用稳定）。
// 轮询/行更新重建行对象时，未变化字段的列经 React.memo 跳过渲染，
// 避免整行控件（Button/Switch/Select/Input/Tooltip 等）随 Data 值更新全部重渲染。

const NoCell = memo(function NoCell({ order }: { order: number }) {
  return <>{order}</>;
});

/**
 * 逐行重复控件的可访问名称：动作 + 行号 + 当前地址。
 * 行号随重排更新；地址取可见 draft 文本，兼容范围写法并在地址提交后同步更新。
 */
function rowControlAriaLabel(
  t: TFunction,
  action: string,
  rowNumber: number,
  addressText: string,
): string {
  const address = addressText.trim();
  return address === ""
    ? t("table.rowControlLabelNoAddress", { action, row: rowNumber })
    : t("table.rowControlLabel", { action, row: rowNumber, address });
}

type EditableCellColumnKey =
  | "name"
  | "address"
  | "addressAlias"
  | "data"
  | "comment";

/** 可编辑单元格名称：表头 + 行号 + 当前地址 + 本地化表类型。 */
function editableCellAriaLabel(
  t: TFunction,
  column: string,
  rowNumber: number,
  addressText: string,
  tableType: string,
): string {
  const address = addressText.trim();
  return address === ""
    ? t("table.editableCellLabelNoAddress", {
        column,
        row: rowNumber,
        tableType,
      })
    : t("table.editableCellLabel", {
        column,
        row: rowNumber,
        address,
        tableType,
      });
}

function editableCellRowContext(
  row: RegisterRow,
  radix: RegisterRadix,
  t: TFunction,
): { rowNumber: number; addressText: string } {
  if (isVirtualBitRow(row)) {
    const address =
      row.addressValue === null
        ? ""
        : formatRegisterAddress(row.__virtualBit.address, radix, row.__virtualBit.addressLayout);
    return {
      rowNumber: row.__virtualBit.parentOrder,
      addressText:
        address === ""
          ? ""
          : `${address} ${t("table.bitLabel", { bit: row.__virtualBit.bit })}`,
    };
  }
  if (isVirtualChildRow(row)) {
    return {
      rowNumber: row.__virtualChild.parentOrder,
      addressText:
        row.addressValue === null
          ? ""
          : formatRegisterAddress(row.__virtualChild.address, radix, row.__virtualChild.addressLayout),
    };
  }
  return { rowNumber: row.order, addressText: row.addressDraft };
}

/** Format accessible names when interactive cells replace hidden placeholders. */
function DeferredCellLabel({
  row,
  column,
  radix,
  tableType,
  columnLabel,
  children,
}: {
  row: RegisterRow;
  column: EditableCellColumnKey;
  radix: RegisterRadix;
  tableType: string;
  /** 覆盖列名（插件表用插件翻译，不回退到宿主固定槽位）。 */
  columnLabel?: string;
  children: (label: string) => React.ReactNode;
}): React.ReactNode {
  const { t } = useTableTranslation();
  const placeholder = useDeferredCellPlaceholder();
  if (placeholder && !isVirtualRow(row)) return children("");
  const { rowNumber, addressText } = editableCellRowContext(row, radix, t);
  const resolvedColumnLabel =
    columnLabel ??
    (column === "address"
      ? t(radix === "hex" ? "table.addressHex" : "table.addressDec")
      : t(`table.${column}`));
  return children(
    editableCellAriaLabel(t, resolvedColumnLabel, rowNumber, addressText, tableType),
  );
}

interface NameCellProps {
  rowId: RowId;
  name: string;
  ariaLabel: string;
}

const NameCell = memo(function NameCell(props: NameCellProps) {
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--text">
      <span className="register-table__editable-cell-value-wrap__text">
        {props.name}
      </span>
    </DeferredCellPlaceholder>
  ) : (
    <NameControl {...props} />
  );
});

function NameControl({
  rowId,
  name,
  ariaLabel,
}: NameCellProps): React.ReactNode {
  // 可撤销（TECH_DESIGN §24.4）：改名经 store.setRowName 入撤销栈。
  const setRowName = useAppStore((s) => s.setRowName);
  return (
    <EditableCellValue
      value={name}
      columnKey="name"
      ariaLabel={ariaLabel}
      onCommit={(value) => setRowName(rowId, value)}
    />
  );
}

interface RegisterCellProps {
  rowId: RowId;
  addressDraft: string;
  ariaLabel: string;
  /** 地址校验错误（store 记录）：有值时红框 + Tooltip 显示具体原因。 */
  error?: RowFailure | undefined;
}

const RegisterCell = memo(function RegisterCell(props: RegisterCellProps) {
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder
      className={`register-table__virtual-placeholder--text${
        props.error === undefined
          ? ""
          : " register-table__virtual-placeholder--error"
      }`}
    >
      <span className="register-table__editable-cell-value-wrap__text">
        {props.addressDraft}
      </span>
    </DeferredCellPlaceholder>
  ) : (
    <RegisterControl {...props} />
  );
});

function RegisterControl({
  rowId,
  addressDraft,
  ariaLabel,
  error,
}: RegisterCellProps): React.ReactNode {
  const { t, i18n } = useTableTranslation();
  const commitRowAddress = useAppStore((s) => s.commitRowAddress);
  const errorTip =
    error !== undefined
      ? i18n.exists(error.messageKey)
        ? t(error.messageKey)
        : error.messageKey
      : undefined;
  return (
    <EditableCellValue
      value={addressDraft}
      columnKey="address"
      ariaLabel={ariaLabel}
      error={error !== undefined}
      {...(errorTip !== undefined ? { errorTip } : {})}
      onCommit={(value) => {
        // 校验、输入保留（§23）、校验错误记录/清除统一由 store 的 commitRowAddress 处理。
        commitRowAddress(rowId, value);
      }}
    />
  );
}

interface AddressAliasCellProps {
  rowId: RowId;
  aliasId: string;
  value: string;
  disabled: boolean;
  ariaLabel: string;
}

const AddressAliasCell = memo(function AddressAliasCell(
  props: AddressAliasCellProps,
): React.ReactNode {
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--text">
      <span className="register-table__editable-cell-value-wrap__text">
        {props.value}
      </span>
    </DeferredCellPlaceholder>
  ) : (
    <AddressAliasControl {...props} />
  );
});

function AddressAliasControl({
  rowId,
  aliasId,
  value,
  disabled,
  ariaLabel,
}: AddressAliasCellProps): React.ReactNode {
  const { t, i18n } = useTableTranslation();
  const commitRowAddressAlias = useAppStore((s) => s.commitRowAddressAlias);
  // 别名文本不持久化：失败草稿绑定当时的规范值；地址变化（撤销/改编号/回读）后自动失效。
  const [rejected, setRejected] = useState<{
    base: string;
    text: string;
    error: MamepError;
  } | null>(null);
  const activeRejection =
    rejected !== null && rejected.base === value ? rejected : null;
  const errorTip =
    activeRejection === null
      ? undefined
      : i18n.exists(activeRejection.error.userMessageKey)
        ? t(activeRejection.error.userMessageKey)
        : activeRejection.error.userMessageKey;
  return (
    <EditableCellValue
      value={activeRejection?.text ?? value}
      columnKey="addressAlias"
      ariaLabel={ariaLabel}
      disabled={disabled}
      error={activeRejection !== null}
      {...(errorTip !== undefined ? { errorTip } : {})}
      onCommit={(text) => {
        const result = commitRowAddressAlias(rowId, aliasId, text);
        if (result.ok) setRejected(null);
        else
          setRejected({ base: value, text, error: result.error });
      }}
    />
  );
}

interface WpCellProps {
  rowId: RowId;
  rowNumber: number;
  addressDraft: string;
  pollingEnabled: boolean;
  hasAddress: boolean;
  communicationReasonId: string;
}

type WpVisualState = "off" | "paused" | "waiting" | "success" | "failure";

const WpCell = memo(function WpCell(props: WpCellProps) {
  const communicationAvailable = useAppStore((s) =>
    isCommunicationAvailable(s.connectionState),
  );
  const pollingOutcome = useAppStore((s) => s.pollingOutcomes[props.rowId]);
  // Keep the native switch and status icon mounted throughout scrolling.
  // Replacing them would reset focus and the waiting indicator's animation.
  return (
    <WpControl
      {...props}
      communicationAvailable={communicationAvailable}
      pollingOutcome={pollingOutcome}
    />
  );
});

interface WpControlProps extends WpCellProps {
  communicationAvailable: boolean;
  pollingOutcome: "success" | "failure" | undefined;
}

/** Mount tooltip positioning only while the user points at the polling control. */
function PollingTooltip({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <span
      className="register-table__wp-hint"
      onPointerEnter={() => setOpen(true)}
      onPointerLeave={() => setOpen(false)}
    >
      {children}
      {open ? (
        <Tooltip title={title} open trigger={[]}>
          <span className="register-table__wp-hint-anchor" aria-hidden />
        </Tooltip>
      ) : null}
    </span>
  );
}

/** Keep cell controls mounted; create tooltip positioning only on hover or focus. */
function CellTooltip({
  title,
  placement = "top",
  children,
}: {
  title: string | undefined;
  placement?: TooltipProps["placement"];
  children: React.ReactNode;
}): React.ReactNode {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <span
      className="register-table__cell-hint"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
      onKeyDownCapture={(event) => {
        if (event.key === "Escape") {
          setHovered(false);
          setFocused(false);
        }
      }}
    >
      {children}
      {title !== undefined && (hovered || focused) ? (
        <Tooltip title={title} placement={placement} open trigger={[]}>
          <span className="register-table__wp-hint-anchor" aria-hidden />
        </Tooltip>
      ) : null}
    </span>
  );
}

function WpControl({
  rowId,
  rowNumber,
  addressDraft,
  pollingEnabled,
  hasAddress,
  communicationReasonId,
  communicationAvailable,
  pollingOutcome,
}: WpControlProps): React.ReactNode {
  const { t, i18n } = useTableTranslation();
  const statusId = useId();
  const localReasonId = useId();
  const failure = useAppStore((s) => s.rowResults[rowId]);
  // Display seconds without re-rendering the control on every fast response.
  const lastReadSecond = useAppStore((s) => {
    const completedAt = s.rowReadCompletions[rowId]?.receivedAt;
    return completedAt === undefined ? undefined : Math.floor(completedAt / 1000);
  });
  // 可撤销（§24.4「修改轮询设置」）：经 store.setPollingEnabled 入撤销栈。
  const setPollingEnabled = useAppStore((s) => s.setPollingEnabled);
  const reason = !communicationAvailable
    ? t("table.connectBeforeCommunication")
    : !hasAddress
      ? t("table.emptyAddressTooltip")
      : null;
  const disabled = reason !== null;
  const describedBy =
    reason === null
      ? statusId
      : communicationAvailable
        ? localReasonId
        : communicationReasonId;
  const pollingState: WpVisualState = !pollingEnabled
    ? "off"
    : !communicationAvailable || !hasAddress
      ? "paused"
      : (pollingOutcome ?? "waiting");
  const failureDetail =
    failure === undefined
      ? null
      : i18n.exists(failure.messageKey)
        ? t(failure.messageKey)
        : failure.messageKey;
  const statusLabel =
    pollingState === "off"
      ? t("table.wpStateOff")
      : pollingState === "paused"
        ? t("table.wpStatePaused")
        : pollingState === "waiting"
          ? t("table.wpStateWaiting")
          : pollingState === "success"
            ? t("table.wpStateSuccess")
            : failureDetail === null
              ? t("table.wpStateFailure")
              : t("table.wpStateFailureDetail", { detail: failureDetail });
  const lastUpdateLabel = lastReadSecond === undefined
    ? t("table.lastUpdateUnknown")
    : t("table.lastUpdateAt", {
        time: new Date(lastReadSecond * 1000).toLocaleTimeString(i18n.language, {
          hour12: false,
        }),
      });
  const statusDescription = pollingState === "off"
    ? statusLabel
    : `${statusLabel} · ${lastUpdateLabel}`;
  const tooltipTitle =
    reason ?? (pollingState === "off" ? t("table.wpHint") : statusDescription);
  return (
    <>
      <PollingTooltip title={tooltipTitle}>
        <span className="register-table__wp" data-polling-state={pollingState}>
          <button
            type="button"
            role="switch"
            className="register-table__wp-switch"
            aria-label={rowControlAriaLabel(
              t,
              t("table.pollAction"),
              rowNumber,
              addressDraft,
            )}
            aria-checked={pollingEnabled}
            disabled={disabled}
            aria-describedby={describedBy}
            onClick={() => setPollingEnabled(rowId, !pollingEnabled)}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                setPollingEnabled(rowId, event.key === "ArrowRight");
              }
            }}
          >
            <span className="register-table__wp-thumb" aria-hidden>
              <WpStatusIndicator state={pollingState} />
            </span>
          </button>
        </span>
      </PollingTooltip>
      <span id={statusId} className="register-table__sr-only">
        {statusDescription}
      </span>
      {reason !== null && communicationAvailable ? (
        <span id={localReasonId} className="register-table__sr-only">
          {reason}
        </span>
      ) : null}
    </>
  );
}

function WpStatusIndicator({
  state,
}: {
  state: WpVisualState;
}): React.ReactNode {
  if (state !== "waiting" && state !== "success" && state !== "failure") {
    return null;
  }
  return (
    <span
      className={`register-table__wp-indicator register-table__wp-indicator--${state}`}
      aria-hidden="true"
    >
      {state === "waiting" ? (
        <LoadingOutlined spin />
      ) : state === "success" ? (
        <CheckOutlined />
      ) : (
        <CloseOutlined />
      )}
    </span>
  );
}

interface ReadCellProps {
  rowId: RowId;
  rowNumber: number;
  addressDraft: string;
  hasAddress: boolean;
  /** 范围长度与类型合法集匹配：不匹配时禁用读写。 */
  typeCountValid: boolean;
  communicationReasonId: string;
}

const ReadCell = memo(function ReadCell(props: ReadCellProps) {
  const { t } = useTableTranslation();
  const communicationAvailable = useAppStore((s) =>
    isCommunicationAvailable(s.connectionState),
  );
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--button">
      <button
        type="button"
        className="register-table__row-action register-table__row-action--read"
        disabled={
          !communicationAvailable || !props.hasAddress || !props.typeCountValid
        }
        tabIndex={-1}
      >
        {t("table.read")}
      </button>
    </DeferredCellPlaceholder>
  ) : (
    <ReadControl {...props} communicationAvailable={communicationAvailable} />
  );
});

interface ReadControlProps extends ReadCellProps {
  communicationAvailable: boolean;
}

function ReadControl({
  rowId,
  rowNumber,
  addressDraft,
  hasAddress,
  typeCountValid,
  communicationReasonId,
  communicationAvailable,
}: ReadControlProps): React.ReactNode {
  const { t } = useTableTranslation();
  const localReasonId = useId();
  const host = useAppStore((s) => s.host);
  const updateRow = useAppStore((s) => s.updateRow);
  const recordManualResult = useAppStore((s) => s.recordManualResult);
  const reason = !communicationAvailable
    ? t("table.connectBeforeCommunication")
    : !hasAddress
      ? t("table.emptyAddressTooltip")
      : !typeCountValid
        ? t("table.typeInvalidTooltip")
        : null;
  const disabled = reason !== null;
  const describedBy =
    reason === null
      ? undefined
      : communicationAvailable
        ? localReasonId
        : communicationReasonId;
  // 单行读逻辑统一在 row-io.readRowById（与 F8 读选中行快捷键共用）。
  const handleRead = (): void => {
    if (
      host === null ||
      host === undefined ||
      !isCommunicationAvailable(useAppStore.getState().connectionState)
    ) {
      return;
    }
    void readRowById(host, rowId, { updateRow, recordManualResult });
  };
  const button = (
    <button
      type="button"
      className="register-table__row-action register-table__row-action--read"
      disabled={disabled}
      aria-label={rowControlAriaLabel(
        t,
        t("table.read"),
        rowNumber,
        addressDraft,
      )}
      aria-describedby={describedBy}
      onClick={handleRead}
    >
      {t("table.read")}
    </button>
  );
  // 禁用元素不触发 Tooltip，需包一层 span；文本原因同时供 aria-describedby 读取。
  return (
    <>
      <CellTooltip title={reason ?? undefined}>{button}</CellTooltip>
      {reason !== null && communicationAvailable ? (
        <span id={localReasonId} className="register-table__sr-only">
          {reason}
        </span>
      ) : null}
    </>
  );
}

interface DataCellProps {
  sheetType: SheetType;
  dataType: DataType;
  registerCount: number;
  rowId: RowId;
  cellText: string;
  ariaLabel: string;
  /** Data 校验错误（store 记录）：有值时红框 + Tooltip 显示具体原因。 */
  error?: RowFailure | undefined;
}

interface DataStatusProps {
  failure: RowFailure | undefined;
  dirty: boolean;
  success: RowSuccess | undefined;
}

const DataCell = memo(function DataCell(props: DataCellProps) {
  const { t } = useTableTranslation();
  const setRowDataType = useAppStore((s) => s.setRowDataType);
  const resolver = useAppStore((s) => s.dataTypeResolver);
  const parsed =
    props.dataType === "bool" && props.cellText.trim() !== ""
      ? resolver.parse(props.cellText, "bool")
      : null;
  const valueError =
    parsed !== null && !parsed.ok
      ? { messageKey: parsed.error.userMessageKey, detail: parsed.error.code }
      : undefined;
  const bitTable = coreTableTypeMeta(props.sheetType)?.bitValue === true;
  const typeError = bitTable ? rowDataTypeError(props.sheetType, props, resolver) : null;
  const needsRepair = bitTable && props.dataType !== "bool";
  const error = typeError === null ? valueError ?? props.error
    : { messageKey: typeError.userMessageKey, detail: typeError.code };
  const failure = useAppStore((s) => s.rowResults[props.rowId]);
  const dirty = useAppStore((s) => s.rowDirty[props.rowId] ?? false);
  const success = useAppStore((s) => s.rowSuccess[props.rowId]);
  const placeholder = useDeferredCellPlaceholder();
  const status =
    failure !== undefined
      ? "error"
      : dirty
        ? "dirty"
        : success
          ? "success"
          : null;
  const content = placeholder && !needsRepair ? (
    <DeferredCellPlaceholder
      className={`register-table__virtual-placeholder--text${
        error === undefined ? "" : " register-table__virtual-placeholder--error"
      }`}
    >
      <span className="register-table__editable-cell-value-wrap__text">
        {props.cellText}
      </span>
      {status === null ? null : (
        <span
          className={`register-table__status-dot register-table__status-dot--${status}`}
          aria-hidden="true"
        />
      )}
    </DeferredCellPlaceholder>
  ) : (
    <DataControl
      {...props}
      error={error}
      failure={failure}
      dirty={dirty}
      success={success}
    />
  );
  return needsRepair ? (
    <Flex align="center">
      <div style={{ flex: 1, minWidth: 0 }}>{content}</div>
      <Button size="small" type="link" onClick={() => setRowDataType(props.rowId, "bool")}>
        {t("table.repairBool")}
      </Button>
    </Flex>
  ) : content;
});

interface DataControlProps extends DataCellProps, DataStatusProps {}

function DataControl({
  dataType,
  registerCount,
  rowId,
  cellText,
  ariaLabel,
  error,
  failure,
  dirty,
  success,
}: DataControlProps): React.ReactNode {
  const { t, i18n } = useTableTranslation();
  const commitCellText = useAppStore((s) => s.commitCellText);
  // 显示优先级：失败态 > 编辑完成态 > 成功态（§row-result）。
  const dot =
    failure !== undefined ? (
      <RowStatusDot status="error" failure={failure} />
    ) : dirty ? (
      <RowStatusDot status="dirty" />
    ) : success !== undefined ? (
      <RowStatusDot status="success" kind={success.kind} />
    ) : null;
  const errorTip =
    error !== undefined
      ? i18n.exists(error.messageKey)
        ? t(error.messageKey)
        : error.messageKey
      : undefined;
  return (
    <EditableCellValue
      value={cellText}
      timestampRegisterCount={isUnixTimestampType(dataType) ? registerCount : undefined}
      readRowId={rowId}
      columnKey="data"
      ariaLabel={ariaLabel}
      error={error !== undefined}
      {...(errorTip !== undefined ? { errorTip } : {})}
      trailing={dot}
      onCommit={(value) => {
        // 校验、输入保留（§23）、编辑完成态/校验错误统一由 store 的 commitCellText 处理。
        commitCellText(rowId, value);
      }}
    />
  );
}

/**
 * 寄存器行操作结果状态点（Data 列，三态）。
 * 纯颜色区分（§25.5 配 Tooltip 文字与 aria-label）；编辑态不显示（由 EditableCellValue 控制）。
 */
function RowStatusDot({
  status,
  kind,
  failure,
}: {
  status: "success" | "dirty" | "error";
  kind?: "read" | "write";
  failure?: { messageKey: string; detail: string | null };
}): React.ReactNode {
  const { t, i18n } = useTableTranslation();
  let tip: string;
  if (status === "error") {
    // 失败态：承载原因（§20 简短原因），messageKey 不存在时回退显示原文。
    const key = failure?.messageKey ?? "";
    tip = i18n.exists(key) ? t(key, { detail: failure?.detail ?? "" }) : key;
  } else if (status === "dirty") {
    tip = t("rowStatus.dirty");
  } else {
    tip =
      kind === "write"
        ? t("rowStatus.writeSuccess")
        : t("rowStatus.readSuccess");
  }
  return (
    <Tooltip title={tip}>
      <span
        className={`register-table__status-dot register-table__status-dot--${status}`}
        role="img"
        aria-label={tip}
      />
    </Tooltip>
  );
}

interface WriteCellProps {
  sheetId: SheetId;
  writable: boolean;
  rowId: RowId;
  rowNumber: number;
  addressDraft: string;
  hasAddress: boolean;
  /** 范围长度与类型合法集匹配：不匹配时禁用读写。 */
  typeCountValid: boolean;
  communicationReasonId: string;
}

const WriteCell = memo(function WriteCell(props: WriteCellProps) {
  const { t } = useTableTranslation();
  const communicationAvailable = useAppStore((s) =>
    isCommunicationAvailable(s.connectionState),
  );
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--button">
      <button
        type="button"
        className="register-table__row-action register-table__row-action--write"
        disabled={
          !communicationAvailable ||
          !props.hasAddress ||
          !props.typeCountValid ||
          !props.writable
        }
        tabIndex={-1}
      >
        {t("table.write")}
      </button>
    </DeferredCellPlaceholder>
  ) : (
    <WriteControl {...props} communicationAvailable={communicationAvailable} />
  );
});

interface WriteControlProps extends WriteCellProps {
  communicationAvailable: boolean;
}

function WriteControl({
  sheetId,
  writable,
  rowId,
  rowNumber,
  addressDraft,
  hasAddress,
  typeCountValid,
  communicationReasonId,
  communicationAvailable,
}: WriteControlProps): React.ReactNode {
  const { t } = useTableTranslation();
  const localReasonId = useId();
  const host = useAppStore((s) => s.host);
  const appendMessage = useAppStore((s) => s.appendMessage);
  const recordManualResult = useAppStore((s) => s.recordManualResult);
  const updateRow = useAppStore((s) => s.updateRow);
  // Use the same table capability in deferred and active button states.
  const reason = !communicationAvailable
    ? t("table.connectBeforeCommunication")
    : !hasAddress
      ? t("table.emptyAddressTooltip")
      : !typeCountValid
        ? t("table.typeInvalidTooltip")
        : !writable
          ? t("table.readOnlyTable")
          : null;
  const disabled = reason !== null;
  const describedBy =
    reason === null
      ? undefined
      : communicationAvailable
        ? localReasonId
        : communicationReasonId;

  // 单行写逻辑（含每表写后回读配置）统一在 row-io.writeRowById
  // （与 Ctrl+Shift+Enter 写选中行快捷键共用）。
  const handleWrite = (): void => {
    if (
      host === null ||
      host === undefined ||
      !isCommunicationAvailable(useAppStore.getState().connectionState)
    ) {
      return;
    }
    void writeRowById(host, sheetId, rowId, {
      updateRow,
      recordManualResult,
      appendMessage,
    });
  };
  const button = (
    <button
      type="button"
      className="register-table__row-action register-table__row-action--write"
      disabled={disabled}
      aria-label={rowControlAriaLabel(
        t,
        t("table.write"),
        rowNumber,
        addressDraft,
      )}
      aria-describedby={describedBy}
      onClick={handleWrite}
    >
      {t("table.write")}
    </button>
  );
  return (
    <>
      <CellTooltip title={reason ?? undefined}>{button}</CellTooltip>
      {reason !== null && communicationAvailable ? (
        <span id={localReasonId} className="register-table__sr-only">
          {reason}
        </span>
      ) : null}
    </>
  );
}

type RegisterRowLayout = NonNullable<TableTypeContribution["addressLayout"]>;

interface TypeCellProps {
  layout?: RegisterRowLayout | undefined;
  addressDraft: string;
  addressValue: RegisterRow["addressValue"];
  registers: RegisterRow["registers"];
  sheetType: SheetType;
  registerCount: number;
  rowId: RowId;
  dataType: DataType;
}

const TypeCell = memo(function TypeCell(props: TypeCellProps) {
  const { t } = useTableTranslation();
  // Row memoization must not retain an error after validation clears it.
  const errorKey = useAppStore((s) => {
    return rowDataTypeError(props.sheetType, props, s.dataTypeResolver, props.layout)
      ?.userMessageKey;
  });
  const error =
    errorKey === undefined ? undefined : { messageKey: errorKey, detail: null };
  const useNativeSelect = useContext(MobileNativeSelectContext);
  const placeholder = useDeferredCellPlaceholder();
  const labelKey = dataTypeLabelKey(props.dataType);
  const label = props.layout?.scalarTypes?.find(o => o.type === props.dataType)?.label ?? (labelKey === null ? String(props.dataType) : t(labelKey));
  return placeholder &&
    !useNativeSelect &&
    !coreTableTypeMeta(props.sheetType)?.bitValue ? (
    <DeferredCellPlaceholder
      className={`register-table__virtual-placeholder--select${
        error === undefined
          ? ""
          : " register-table__virtual-placeholder--error"
      }`}
    >
      <span className="register-table__virtual-placeholder-select-value">
        {registerTypeCaption(label, props.dataType)}{props.layout?.scalarTypes && error ? ` · ${t("errors.rowRepairRequired")}` : ""}
      </span>
      <span className="register-table__virtual-placeholder-select-arrow">
        <DownOutlined />
      </span>
    </DeferredCellPlaceholder>
  ) : (
    <TypeControl {...props} error={error} />
  );
});

function TypeControl({
  layout,
  sheetType,
  registerCount,
  rowId,
  dataType,
  error,
}: TypeCellProps & { error: RowFailure | undefined }): React.ReactNode {
  const { t, i18n } = useTableTranslation();
  const setRowDataType = useAppStore((s) => s.setRowDataType);
  const host = useAppStore((s) => s.host);
  // 插件数据类型：贡献点声明（id/titleKey）+ 已注册运行时（resolver.list）。
  // 注意：订阅 resolver 对象本身（稳定引用），list() 在渲染时调用避免 selector 返回新数组触发无限重渲染。
  const dataTypeResolver = useAppStore((s) => s.dataTypeResolver);
  const dataTypeContributions = usePluginContributions<DataTypeContribution>(
    host,
    "dataType",
  );
  const registeredTypes = dataTypeResolver.list();
  const pluginDataTypeOptions = dataTypeContributions
    .filter((c) => registeredTypes.includes(c.payload.id))
    .map((c) => ({
      value: c.payload.id,
      label: i18n.exists(c.payload.titleKey)
        ? t(c.payload.titleKey)
        : c.payload.id,
    }));
  const errorTip =
    error !== undefined
      ? i18n.exists(error.messageKey)
        ? t(error.messageKey)
        : error.messageKey
      : undefined;
  return (
    <CellTooltip
      title={errorTip ?? (isUnixTimestampType(dataType) ? t("table.unixTimestampHint") : undefined)}
      placement="topLeft"
    >
      <RegisterTypePicker
        dataType={dataType}
        label={t("table.type")}
        scaleLabel={t("table.scale")}
        invalid={error !== undefined}
        repairLabel={layout?.scalarTypes && error ? `${layout.scalarTypes.find(o => o.type === dataType)?.label ?? dataType} · ${t("errors.rowRepairRequired")}` : undefined}
        onChange={(nextType) => setRowDataType(rowId, nextType)}
        options={layout?.scalarTypes?.map(o => ({value: o.type, label: o.label})) ?? [
          ...RADIX_OPTIONS.filter(
            (r) => coreTableTypeMeta(sheetType) === null || r !== "bool",
          ).map((r) => {
            const type = combineRadixScale(r, "1", registerCount);
            const disabled =
              type === null ||
              !dataTypeResolver.isValidRegisterCount(type, registerCount);
            const counts =
              r === "float"
                ? [2, 4]
                : dataTypeResolver.registerCounts(type ?? r);
            return {
              value: r,
              dataType: type ?? r,
              label: t(RADIX_LABEL_KEYS[r]),
              disabled,
              title: disabled
                ? t("table.typeRegisterCounts", {
                    counts: Array.isArray(counts) ? counts.join(", ") : counts,
                  })
                : "",
            };
          }),
          ...pluginDataTypeOptions.map((o) => ({
            ...o,
            disabled: registerCount !== 1,
            title:
              registerCount !== 1
                ? t("table.typeRegisterCounts", { counts: "1" })
                : "",
          })),
        ]}
      />
    </CellTooltip>
  );
}

interface CommentCellProps {
  rowId: RowId;
  comment: string;
  ariaLabel: string;
}

const CommentCell = memo(function CommentCell(props: CommentCellProps) {
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--text">
      <span className="register-table__editable-cell-value-wrap__text">
        {props.comment}
      </span>
    </DeferredCellPlaceholder>
  ) : (
    <CommentControl {...props} />
  );
});

function CommentControl({
  rowId,
  comment,
  ariaLabel,
}: CommentCellProps): React.ReactNode {
  // 可撤销（TECH_DESIGN §24.4）：改备注经 store.setRowComment 入撤销栈。
  const setRowComment = useAppStore((s) => s.setRowComment);
  return (
    <EditableCellValue
      value={comment}
      columnKey="comment"
      ariaLabel={ariaLabel}
      onCommit={(value) => setRowComment(rowId, value)}
    />
  );
}

// ---- 范围行虚拟子行（+ 子行可编辑化）----
// Each child represents one register. Address shows its read-only address.
// Name, Data, Type (including Scale), and Comment edits update the parent through
// commitChildCellText / setChildMeta. Children do not expose device or row actions.

/** 子行 Address 列：实际地址（按表进制格式化），只读。 */
const ChildAddressCell = memo(function ChildAddressCell({
  row,
  radix,
}: {
  row: VirtualChildRow;
  radix: RegisterRadix;
}) {
  return (
    <span className="register-table__derived-address">
      {formatRegisterAddress(row.__virtualChild.address, radix, row.__virtualChild.addressLayout)}
    </span>
  );
});

/** 子行 Name 列：可编辑（写回父行 registers[i].name）。 */
const ChildNameCell = memo(function ChildNameCell({
  row,
  ariaLabel,
}: {
  row: VirtualChildRow;
  ariaLabel: string;
}) {
  const setChildMeta = useAppStore((s) => s.setChildMeta);
  return (
    <EditableCellValue
      value={row.name}
      columnKey="name"
      ariaLabel={ariaLabel}
      onCommit={(value) =>
        setChildMeta(row.__virtualChild.parentRowId, row.__virtualChild.index, {
          name: value,
        })
      }
    />
  );
});

/** 子行 Data 列：可编辑（按子行自身 Type 解析，回写父行 registerValues[i] 并同步组合文本）。 */
const ChildDataCell = memo(function ChildDataCell({
  row,
  ariaLabel,
}: {
  row: VirtualChildRow;
  ariaLabel: string;
}) {
  const commitChildCellText = useAppStore((s) => s.commitChildCellText);
  return (
    <EditableCellValue
      value={row.cellText}
      readRowId={row.__virtualChild.parentRowId}
      columnKey="data"
      ariaLabel={ariaLabel}
      onCommit={(value) =>
        commitChildCellText(
          row.__virtualChild.parentRowId,
          row.__virtualChild.index,
          value,
        )
      }
    />
  );
});

/** 子行 Type 列：可下拉选择（写回父行 registers[i].dataType，仅影响该子行展示与编辑解析）。 */
const ChildTypeCell = memo(function ChildTypeCell({
  row,
  sheetType,
}: {
  row: VirtualChildRow;
  sheetType: SheetType;
}) {
  const { t } = useTableTranslation();
  const setChildMeta = useAppStore((s) => s.setChildMeta);
  if (coreTableTypeMeta(sheetType)?.bitValue) {
    const key = dataTypeLabelKey(row.dataType);
    return (
      <Typography.Text type="danger">
        {key === null ? row.dataType : t(key)}
      </Typography.Text>
    );
  }
  return (
    <RegisterTypePicker
      dataType={row.dataType}
      label={t("table.type")}
      scaleLabel={t("table.scale")}
      onChange={(nextType) => {
        setChildMeta(row.__virtualChild.parentRowId, row.__virtualChild.index, {
          dataType: nextType,
        });
      }}
      options={RADIX_OPTIONS.filter(
        (r) => r !== "float" && r !== "unix-timestamp" && r !== "bool",
      ).map((r) => ({
        value: r,
        label: t(RADIX_LABEL_KEYS[r]),
        title: "",
      }))}
    />
  );
});

/** 子行 Comment 列：可编辑（写回父行 registers[i].comment）。 */
const ChildCommentCell = memo(function ChildCommentCell({
  row,
  ariaLabel,
}: {
  row: VirtualChildRow;
  ariaLabel: string;
}) {
  const setChildMeta = useAppStore((s) => s.setChildMeta);
  return (
    <EditableCellValue
      value={row.comment}
      columnKey="comment"
      ariaLabel={ariaLabel}
      onCommit={(value) =>
        setChildMeta(row.__virtualChild.parentRowId, row.__virtualChild.index, {
          comment: value,
        })
      }
    />
  );
});

// ---- 位明细虚拟行----
// 位行 = 一个 16 位寄存器展开出的 16 行之一（bit15 → bit0）：Name 列位名称（可编辑，同 Comment 列），
// Address 列显示「寄存器地址 + Bit 序号」（掩码作为 hover 提示），Data 列**只有开关 1/0**
// （未读取时以破折号区分零值；只改当前值、**不写设备**），Comment 列可编辑位注释（入撤销栈）。
// 其余列（No/WP/Read/Write/Type/Scale/拖拽/多选/右键菜单）维持不可用；
// 只读表（discrete-input/input-register）可展开查看但开关与 Name/注释编辑禁用。

/** 位行 Name 列：位名称（可编辑，语义同 Comment 列；只读表禁用）。 */
const BitNameCell = memo(function BitNameCell({
  row,
  writable,
  ariaLabel,
}: {
  row: VirtualBitRow;
  /** 本表可写（只读表禁用编辑）。 */
  writable: boolean;
  ariaLabel: string;
}) {
  const setBitName = useAppStore((s) => s.setBitName);
  return (
    <EditableCellValue
      value={row.name}
      columnKey="name"
      ariaLabel={ariaLabel}
      disabled={!writable}
      onCommit={(value) =>
        setBitName(
          row.__virtualBit.parentRowId,
          row.__virtualBit.registerIndex,
          row.__virtualBit.bit,
          value,
        )
      }
    />
  );
});

/**
 * 位行 Address 列：寄存器地址 + Bit 序号（如 `2000 Bit 15`，只读）；
 * 位掩码（如 `0x8000`）作为 hover 提示保留。
 */
const BitRegisterCell = memo(function BitRegisterCell({
  row,
  radix,
}: {
  row: VirtualBitRow;
  radix: RegisterRadix;
}) {
  const { t } = useTableTranslation();
  return (
    <span
      className="register-table__derived-address"
      title={row.__virtualBit.maskText}
    >
      {`${formatRegisterAddress(row.__virtualBit.address, radix, row.__virtualBit.addressLayout)} ${t(
        "table.bitLabel",
        { bit: row.__virtualBit.bit },
      )}`}
    </span>
  );
});

/**
 * 位行 Data 列：开关旁显示当前位值，未读取时显示破折号；开关仍可切换
 * （按「cellText 派生、失败即全 0」基准）。
 * 只改当前值、**不写设备**、不入撤销栈；只读表的开关禁用。
 */
const BitDataCell = memo(function BitDataCell({
  row,
  writable,
  ariaLabel,
}: {
  row: VirtualBitRow;
  /** 本表可写（只读表禁用切换）。 */
  writable: boolean;
  ariaLabel: string;
}) {
  const setRegisterBitValue = useAppStore((s) => s.setRegisterBitValue);
  const value = row.__virtualBit.value;
  return (
    <div className="register-table__bit-value">
      <Switch
        className="register-table__bit-toggle"
        disabled={!writable}
        checked={value === 1}
        data-register-cell="data"
        aria-label={ariaLabel}
        onChange={(checked) => {
          if (!writable) return;
          setRegisterBitValue(
            // 必须用**真实**父行 rowId（范围行的寄存器子行 id 是派生的虚拟 id，store 中不存在）。
            row.__virtualBit.parentRowId,
            row.__virtualBit.registerIndex,
            row.__virtualBit.bit,
            checked ? 1 : 0,
          );
        }}
      />
      <span className="register-table__bit-reading">{value ?? "—"}</span>
    </div>
  );
});

/** 位行 Comment 列：可编辑位注释（入撤销栈；只读表禁用）。 */
const BitCommentCell = memo(function BitCommentCell({
  row,
  writable,
  ariaLabel,
}: {
  row: VirtualBitRow;
  /** 本表可写（只读表禁用编辑）。 */
  writable: boolean;
  ariaLabel: string;
}) {
  const setBitComment = useAppStore((s) => s.setBitComment);
  return (
    <EditableCellValue
      value={row.comment}
      columnKey="comment"
      ariaLabel={ariaLabel}
      disabled={!writable}
      onCommit={(value) =>
        setBitComment(
          row.__virtualBit.parentRowId,
          row.__virtualBit.registerIndex,
          row.__virtualBit.bit,
          value,
        )
      }
    />
  );
});

// ---- dnd-kit 拖拽排序列----
// 首列选行与排序抓手：仅手柄可拖（setActivatorNodeRef + listeners 经 RowContext 传给手柄按钮），
// 行体空白处不触发拖拽，避免与单元格编辑/多选冲突。排序动作经 app-store.moveRowToIndex
// 落到领域层（packages/register-table 的 moveRowToIndex，arrayMove 语义）。
interface RowContextProps {
  setActivatorNodeRef?: (element: HTMLElement | null) => void | undefined;
  listeners?: SyntheticListenerMap | undefined;
}

const RowContext = createContext<RowContextProps>({});

/** The native checkbox handles selection (including Shift ranges); its visible face is the grip. */
function RowGrip({ children }: { children: React.ReactNode }) {
  const { setActivatorNodeRef, listeners } = useContext(RowContext);
  const bind = useCallback((node: HTMLSpanElement | null) => {
    setActivatorNodeRef?.(node?.querySelector("input") ?? null);
  }, [setActivatorNodeRef]);
  return (
    <span ref={bind} {...listeners} className="register-table__row-grip">
      <HolderOutlined aria-hidden />
      {children}
    </span>
  );
}

// ---- 表头拖拽列宽----
// 通过 Table components.header.cell 自定义表头单元格；width/onResize 经 column.onHeaderCell 透传。
// east 手柄使用 mousedown 记录起点与当前渲染宽度，document 级 mousemove/mouseup 计算增量，
// 不依赖第三方拖拽组件。
// 备注列默认填充剩余空间。自动适配后可继续手动调整数据列。
// 以下行号与操作列只参与自动适配，不提供手动拖宽手柄。
const FIXED_WIDTH_COLUMNS = new Set<string>([
  "no",
  "wp",
  "read",
  "write",
]);

interface ResizeCallbackData {
  size: { width: number; height: number };
}

interface ResizeHeaderCellProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  /** 列配置宽度（px）。 */
  width?: number;
  /** 拖拽回调：由 onHeaderCell 透传（非 antd 标准 ColumnType 属性，仅自定义 header cell 消费）。 */
  onResize?: (event: MouseEvent, data: ResizeCallbackData) => void;
  /** 拖拽结束回调（mouseup）：一次性提交最终列宽（持久化），避免拖拽帧级写 store。 */
  onResizeEnd?: () => void;
  /** 列唯一 key（列拖拽 useSortable id）。antd rowSelection 列没有该字段 → 判定为不可拖拽列。 */
  "data-column-key"?: string;
}

/**
 * 表头单元格（列宽手柄 + 列拖拽排序）。
 * - 列宽：经 onHeaderCell 透传 width/onResize/onResizeEnd，仅「有默认宽且非固定宽」的可调列渲染 east 手柄。
 * - 列拖拽：useSortable 绑到整个 th（attributes/listeners），水平方向排序；
 *   rowSelection 列（id 为 undefined）用 disabled 对象形式只禁拖动、仍可作其他列排序的放置边界。
 * - 交互边界：east 手柄 mousedown 已 stopPropagation/preventDefault → 拖手柄只调宽、不排序；
 *   拖 th 其余区域 → 排序、不调宽。两者互不干扰。
 * - 拖拽跟随/让位：水平 transform + transition（与行拖拽 MemoRow 同款）；拖完 transform 归零恢复。
 */
function HeaderCell(props: ResizeHeaderCellProps): React.ReactNode {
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
  const {
    attributes,
    listeners,
    setNodeRef,
    isDragging,
    transform,
    transition,
  } = useSortable({
    id: id ?? "__mamep_selection_column__",
    // 只禁拖动（selection 列不可被拖走，仍可作为其他列排序的放置边界）；其余列默认可拖。
    ...(dragDisabled
      ? { disabled: { draggable: true, droppable: false } }
      : {}),
  });
  // dnd-kit attributes 会覆盖 th 语义（role="button" + tabIndex=0 可聚焦），这会破坏
  // 表格语义（如 getByRole("button", {name:"Read"}) 会把表头误匹配成按钮）并干扰 Tab 焦点序列，
  // 故只应用 aria-* 描述属性，跳过 role/tabIndex（与行级 MemoRow 用显式 role="row" 覆盖同理）。
  const {
    role: _dragRole,
    tabIndex: _dragTabIndex,
    ...sortableAttributes
  } = attributes;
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
    ...(isDragging
      ? { position: "relative", zIndex: 9999, userSelect: "none" }
      : {}),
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

/**
 * 行级 memo 的 <tr> props（性能优化）：`_record`/`_index`/`_selection`/`_colOrder` 经 onRow 注入，
 * 仅供 React.memo 比较器判断该行数据/位置/选中集合/列顺序是否变化，不渲染到 DOM。
 * 选中集合参与比较：选中变化时全行重渲染，刷新 rowSelection 复选框的事件闭包（避免陈旧闭包破坏多选）。
 * 列顺序签名参与比较：列拖拽排序后数据行必须同步重渲染（否则表头/数据错位）；
 * 列宽拖拽不改变签名，行仍可跳过渲染（保持列宽拖拽的帧级优化）。
 */
interface MemoTableRowProps {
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
function memoRowStyleSignature(style: React.CSSProperties | undefined): string {
  return JSON.stringify(style ?? null);
}

interface RegisterTableProps {
  sheetId: SheetId;
  /** 生产启动时先提交工具栏，下一帧挂载表体；组件单测默认即时挂载。 */
  deferBody?: boolean;
}

/**
 * 虚拟滚动启用阈值：默认工作区为 50 行，若沿用 500 行阈值会在启动时一次性提交
 * 全部可编辑单元格，形成数百毫秒 Long Task。20 行以上统一虚拟渲染；小表仍走普通表格。
 */
const VIRTUAL_SCROLL_THRESHOLD = 20;
/** 直接使用组件（含单测）保持原 500 行阈值；生产启动由 MamepApp 显式启用 20 行阈值。 */
const DIRECT_RENDER_VIRTUAL_THRESHOLD = 500;
/**
 * 虚拟表首次提交时的保守表体高度（px）：scroll.y 必须为数字。先只挂载约 8 行，
 * 首帧后 ResizeObserver 再校正到真实高度，避免启动时一次创建整屏可编辑单元格。
 */
const FALLBACK_VIRTUAL_HEIGHT = 240;
const GRIP_COLUMN_WIDTH = 44;

/** antd Table 未在公开类型暴露但 virtual 模式运行时透传的 props（见 InternalTable virtualProps）。 */
interface RegisterTableVirtualProps {
  /** 虚拟滚动固定行高。 */
  listItemHeight?: number;
  /** 表格在 Flex 中占满剩余空间（虚拟滚动需要高度受限）。 */
  style?: React.CSSProperties;
}

// memo：多标签页下仅当本表自身 props（sheetId）/订阅数据变化才重渲染，
// 避免切换页签时所有已挂载表随父组件（MamepApp）整体重渲染（Tab 切换卡顿根因）。
const RegisterTableContent = memo(function RegisterTableContent({
  sheetId,
  deferBody = false,
}: RegisterTableProps): React.ReactNode {
  const { t, i18n } = useTableTranslation();
  // antd 全局 message（App.useApp）：Read All 完成结果富内容提示；
  // 由插件声明需要确认的命令使用宿主弹窗。
  // 应用已在 MamepApp 用 <AntApp> 包裹（测试须包 <AntApp>，见 BottomPanel.test.tsx）。
  const { message, modal } = AntApp.useApp();
  const host = useAppStore((s) => s.host);
  // 插件工具栏动作贡献：payload 为数组（一插件可贡献多个动作），
  // 按目标表类型过滤（核心表匹配 holding-register；插件表匹配 <pluginId>:<tableTypeId>）。
  const sheetType = useAppStore(
    (s) =>
      s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.type ??
      "holding-register",
  );
  // 本表可写（位明细）：只读表（discrete-input/input-register）位切换与位注释编辑禁用。
  const dataTypeResolver = useAppStore((s) => s.dataTypeResolver);
  const tableTypeContributions = usePluginContributions<TableTypeContribution>(
    host,
    "tableType",
  );
  const pluginTable = tableTypeContributions.find(
    ({ pluginId, payload }) => sheetType === `${pluginId}:${payload.id}`,
  )?.payload;
  // 插件表可声明协议不支持写入：连同核心只读表一起隐藏写入列与位编辑。
  const sheetWritable =
    sheetTypeWritable(sheetType, pluginTable !== undefined) &&
    pluginTable?.writeDisabled !== true;
  const titleKey = coreTableTypeMeta(sheetType)?.titleKey ?? pluginTable?.titleKey;
  const tableTypeTitle = titleKey === undefined ? sheetType : t(titleKey);
  // 插件表可把地址列声明为另一种可编辑表示（如“参数” ↔“编号”）。
  // 运行时未注册时整列隐藏；resolver 闭包读取当前注册表，插件启停自动生效。
  const pluginAlias = pluginTable?.addressAlias;
  const addressAliasResolver = useAppStore((s) => s.addressAliasResolver);
  const addressAliasHandlers = pluginAlias
    ? addressAliasResolver(pluginAlias.id)
    : null;
  const addressAliasTitle =
    pluginAlias === undefined || addressAliasHandlers === null
      ? null
      : t(pluginAlias.titleKey);
  const addressTitle =
    pluginAlias?.addressTitleKey === undefined
      ? null
      : t(pluginAlias.addressTitleKey);
  const toolbarActions = usePluginContributions<ToolbarActionContribution[]>(
    host,
    "toolbarAction",
  )
    .flatMap((contribution) =>
      contribution.payload.map((payload) => ({
        pluginId: contribution.pluginId,
        payload,
      })),
    )
    .filter((action) => {
      if (action.payload.targetTableTypes)
        return action.payload.targetTableTypes.includes(sheetType);
      const target = action.payload.targetTableType;
      if (target === undefined) return true;
      if (sheetType === "holding-register")
        return target === "holding-register";
      return sheetType === `${action.pluginId}:${target}`;
    });
  // 连接状态订阅：连接/断开时刷新（工具栏「从站地址 / Unit ID」label 按活动协议切换，
  // TCP Unit ID 会话内动态修改；协议只在连接时变化）。
  const connectionState = useAppStore((s) => s.connectionState);
  const communicationAvailable = isCommunicationAvailable(connectionState);
  const communicationReasonId = useId();
  const slaveAddressInputId = useId();
  const setConnectionModalOpen = useAppStore((s) => s.setConnectionModalOpen);
  const cellValidationErrors = useAppStore((s) => s.cellValidationErrors);
  const rows = useAppStore(
    (s) => s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.rows ?? [],
  );
  // 工具栏先提交，表格主体在下一帧挂载：两部分的 React commit 分开，
  // 但 store 中始终使用完整工作区，不产生“部分行被编辑/保存”的中间事实。
  const stagedTableReady = useAfterFirstPaint(true);
  const tableReady = !deferBody || stagedTableReady;
  useEffect(() => {
    if (tableReady) markUiStartup("table-ready");
  }, [tableReady]);
  // 范围行树形数据：registerCount>1 的行带 children（虚拟子行，只读展示）。
  const addressLayout = useAppStore((s) => s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.addressLayout);
  const treeRows = useMemo(() => buildTreeRows(rows, addressLayout), [rows, addressLayout]);
  const [searchText, setSearchText] = useState("");
  const query = searchText.trim().toLowerCase();
  const searchResult = useMemo(
    () =>
      query && treeRows.ok ? searchRegisterRows(treeRows.value, query) : null,
    [treeRows, query],
  );
  const visibleRows = searchResult?.rows ?? (treeRows.ok ? treeRows.value : []);
  const [expandedKeys, setExpandedKeys] = useState<readonly React.Key[]>([]);
  const [searchExpandedKeys, setSearchExpandedKeys] = useState<
    readonly React.Key[] | null
  >(null);
  const changeSearch = (value: string): void => {
    setSearchText(value);
    setSearchExpandedKeys(null);
  };
  // 本表最大行号（No 列宽度自适应）：No 列内容 = antd 树形展开图标 +
  // 行号，虚拟表列宽须静态确定，故按最大行号位数计算列宽（见 no-column-width.ts）。
  // 虚拟子行在 No 列渲染 null，不计入；rows 为父行集合。
  const maxOrder = useMemo(
    () => rows.reduce((max, row) => Math.max(max, row.order), 0),
    [rows],
  );
  /**
   * 大表统一启用 antd 虚拟渲染。
   * antd v6 Virtual BodyGrid 会先按 expandedKeys 扁平化 tree children，
   * 因此范围行/位明细不必再整体关闭 virtual；派生行仍排除拖拽/多选。
   */
  const virtualScrollThreshold = deferBody
    ? VIRTUAL_SCROLL_THRESHOLD
    : DIRECT_RENDER_VIRTUAL_THRESHOLD;
  const virtualScrollingEnabled = rows.length > virtualScrollThreshold;
  const addRow = useAppStore((s) => s.addRow);
  const handleAddRow = useCallback((): void => {
    // 1000 行表的快照、重编号和整表订阅更新不占用按钮点击事件；连续点击仍按
    // 宏任务顺序追加，Store 在每次提交时读取最新行集合。
    scheduleAfterInput(() => addRow(sheetId));
  }, [addRow, sheetId]);
  const appendMessage = useAppStore((s) => s.appendMessage);
  // 确认说明由动作所属插件提供，执行前复核当前表与激活身份。
  const handlePluginToolbarAction = useCallback(
    (action: { pluginId: string; payload: ToolbarActionContribution }) => {
      const actionId = action.payload.id;
      const selectedAtClick = useAppStore.getState().activeSheetId;
      const current = host?.pluginRegistry.captureRegistration(action.pluginId) ?? (() => false);
      const run = (confirmed: boolean) => {
        if (
          host === null ||
          host === undefined ||
          !isCommunicationAvailable(useAppStore.getState().connectionState)
        ) {
          return;
        }
        const state = useAppStore.getState();
        const sheet = state.workspace.sheets.find(
          (item) => item.sheetId === sheetId,
        );
        if (!sheet) return;
        const route = requestRouteForToolbarAction(host, sheet, action.payload);
        if (
          state.activeSheetId !== selectedAtClick ||
          state.unavailablePluginSheetIds.has(sheetId) || !sheet.open ||
          !current() ||
          !host.pluginRegistry.canHandleToolbarAction(
            action.pluginId,
            actionId,
            sheet.type,
          ) ||
          !route.protocol ||
          (sheet.addressTransform?.enabled &&
            !host.pluginRegistry
              .getContributions<AddressTransformContribution>(
                "addressTransform",
              )
              .some(
                ({ payload }) =>
                  payload.id === sheet.addressTransform?.transformId,
              ))
        )
          return;
        void runPluginToolbarAction(host, action.pluginId, actionId, {
          invocation: { sheetType: sheet.type, confirmed, route },
          appendMessage,
        });
      };
      if (host?.pluginRegistry.toolbarActionNeedsConfirmation(action.pluginId, actionId)) {
        if (!action.payload.confirmKey || !i18n.exists(action.payload.confirmKey)) return;
        modal.confirm({
          title: t(action.payload.titleKey),
          content: t(action.payload.confirmKey),
          okText: t("table.confirm"),
          cancelText: t("connection.cancel"),
          onOk: () => run(true),
        });
      } else {
        run(false);
      }
    },
    [appendMessage, host, i18n, modal, sheetId, t],
  );
  const setSheetRegisterRadix = useAppStore((s) => s.setSheetRegisterRadix);
  const setSheetColumnWidths = useAppStore((s) => s.setSheetColumnWidths);
  const persistedColWidths = useAppStore(
    (s) =>
      s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.columnWidths ??
      {},
  );
  // 本表列排列顺序（每表独立，随 workspace 持久化，IndexedDB 自动保存）；null=默认顺序。
  const columnOrder = useAppStore(
    (s) =>
      s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.columnOrder ??
      null,
  );
  const [readAllRunning, setReadAllRunning] = useState(false);
  // 全表读取运行态句柄与递增序号：取消/重新读取的竞态守卫——
  // 只有最新一次读取的 promise 落定才允许改运行态，过期 promise 不再清状态。
  const readAllHandleRef = useRef<BatchReadHandle | null>(null);
  const readAllSeqRef = useRef(0);
  const [menuRowId, setMenuRowId] = useState<RowId | null>(null);
  const [cellTarget, setCellTarget] = useState<CellClipboardTarget | null>(null);
  const openCellClipboard = useCallback(
    (event: React.MouseEvent, target: CellClipboardTarget) => {
      event.preventDefault();
      setMenuRowId(null);
      setCellTarget(target);
    },
    [],
  );
  // 拖拽列宽（每表独立，随 workspace 持久化，IndexedDB 自动保存）：初始化取本表已保存宽度。
  // 拖拽过程仅改本地 state（拖拽帧级渲染只在本表内），mouseup 时一次性提交 store（触发自动保存）。
  // 不逐帧写 store：避免拖拽帧级 workspace 变更引发订阅者重渲染与调度器/保存副作用。
  const [colWidths, setColWidths] =
    useState<Record<string, number>>(persistedColWidths);
  // 最新列宽镜像：拖拽事件内同步更新（不经渲染），保证 mouseup 提交时拿到完整最终值。
  const colWidthsRef = useRef(colWidths);
  const isMobileLayout = useIsMobileLayout();
  const addressOptionHeight = isMobileLayout ? 44 : 32;
  const wideLayout = useLayoutQuery(WIDE_LAYOUT_MEDIA_QUERY);
  const rowHeight = isMobileLayout ? 44 : wideLayout ? 45 : 39;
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
    setOpenMenu((current) => open ? name : current === name ? null : current);
  }
  const [adjustOpen, setAdjustOpen] = useState(false);
  const tableRef = useRef<TableRef | null>(null);
  const tableKeyboardScrollRef = useRef(false);
  const pendingWheelDeltaRef = useRef(0);
  const wheelFrameRef = useRef<number | null>(null);
  const queueTableScrollRef = useRef<(delta: number) => boolean>(() => false);
  const deferredCellRenderStore = useDeferredCellRenderStore();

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
    document.addEventListener(
      "pointerdown",
      clearTableKeyboardScrollOutside,
      true,
    );
    return () => {
      flexEl.removeEventListener("pointerdown", markTableKeyboardScroll, true);
      document.removeEventListener(
        "pointerdown",
        clearTableKeyboardScrollOutside,
        true,
      );
      tableKeyboardScrollRef.current = false;
    };
  }, []);

  useEffect(() => {
    const flexEl = flexRef.current;
    if (flexEl === null) return;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let expectedScrollTop: number | null = null;
    let lastScrollTop =
      flexEl.querySelector<HTMLElement>(".ant-table-tbody-virtual-holder")
        ?.scrollTop ?? 0;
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
      if (
        expectedScrollTop !== null &&
        Math.abs(holder.scrollTop - expectedScrollTop) > 0.5
      ) {
        wheelFrameRef.current = requestAnimationFrame(stepQueuedScroll);
        return;
      }
      expectedScrollTop = null;
      if (pending === 0) return;
      const direction = pending > 0 ? 1 : -1;
      const step = direction * Math.min(Math.abs(pending), rowHeight * 3);
      pendingWheelDeltaRef.current -= step;
      const maxScrollTop = Math.max(
        0,
        holder.scrollHeight - holder.clientHeight,
      );
      const nextScrollTop = Math.min(
        maxScrollTop,
        Math.max(0, holder.scrollTop + step),
      );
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
      if (
        holder === null ||
        !(event.target instanceof Node) ||
        !holder.contains(event.target)
      ) {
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
  }, [deferredCellRenderStore, rowHeight]);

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
  }, [sheetId]);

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
      const header = flexEl.querySelector<HTMLElement>(
        ".ant-table-header, .ant-table-thead",
      );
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
  }, [tableReady]);

  const selectedRowIds = useAppStore((s) => s.selectedRowIds);
  const setSelectedRowIds = useAppStore((s) => s.setSelectedRowIds);
  // Table 为整表生成选择属性；列宽、视口高度变化时复用已有的行标签。
  const getCheckboxProps = useCallback(
    (row: RegisterRow) => ({
      disabled: isVirtualRow(row),
      "aria-label": t("table.dragHandle", { row: row.order }),
    }),
    [t],
  );
  useLayoutEffect(() => {
    if (!searchResult || !selectedRowIds.length) return;
    const state = useAppStore.getState();
    if ((state.activeSheetId ?? state.workspace.activeSheetId) !== sheetId)
      return;
    const visibleIds = new Set(searchResult.rows.map((row) => row.rowId));
    const selection = selectedRowIds.filter((id) => visibleIds.has(id));
    if (selection.length !== selectedRowIds.length) setSelectedRowIds(selection);
  }, [searchResult, selectedRowIds, setSelectedRowIds, sheetId]);
  const insertRowAfter = useAppStore((s) => s.insertRowAfter);
  const insertRowBefore = useAppStore((s) => s.insertRowBefore);
  const moveSelectedRows = useAppStore((s) => s.moveSelectedRows);
  const deleteSelectedRows = useAppStore((s) => s.deleteSelectedRows);
  const copySelectedRows = useAppStore((s) => s.copySelectedRows);
  const cutSelectedRows = useAppStore((s) => s.cutSelectedRows);
  const pasteRows = useAppStore((s) => s.pasteRows);
  // 键盘读写选中行/轮询启停（PRD §8.3 P1）依赖的单行读/写/轮询动作。
  const updateRow = useAppStore((s) => s.updateRow);
  const recordManualResult = useAppStore((s) => s.recordManualResult);
  const setPollingEnabled = useAppStore((s) => s.setPollingEnabled);
  // 撤销/重做（TECH_DESIGN §24.4）：canUndo/canRedo 由历史栈长度派生（按钮禁用态）。
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const canUndo = useAppStore((s) => s.undoStack.length > 0);
  const canRedo = useAppStore((s) => s.redoStack.length > 0);

  // 只订阅本表的 Register 地址进制：行数据变化不触发本选择器，
  // 配合 updateRow 外科手术式更新，非活动表在单行更新时完全不重渲染（性能优化）。
  const registerRadix = useAppStore(
    (s) =>
      s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.registerRadix ??
      "dec",
  );
  const addressRadixLabel = t(
    registerRadix === "hex" ? "table.radixHex" : "table.radixDec",
  );
  const addressMainLabel = addressTitle ?? t("table.settingsAddress");
  const addressColumnLabel =
    addressTitle ??
    t(registerRadix === "hex" ? "table.addressHex" : "table.addressDec");
  // 本表的 Slave Address（每表独立，随表持久化）：受控组件直接读 store、
  // onChange 提交 store（无本地 state 同步问题，区别于列宽拖拽的本地态）。
  const slaveAddress = useAppStore(
    (s) =>
      s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.slaveAddress ??
      defaultConfig.registerTable.slaveAddress,
  );
  const setSheetSlaveAddress = useAppStore((s) => s.setSheetSlaveAddress);
  // 本表写后回读配置（每表独立）：默认关闭。
  const writeVerifyValue = useAppStore((s) =>
    writeVerifyToValue(
      s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.writeVerify ?? {
        mode: "off" as const,
        delayMs: null,
      },
    ),
  );
  const setSheetWriteVerify = useAppStore((s) => s.setSheetWriteVerify);
  // 本表地址变换配置（每表独立）：默认不调整（null）。
  const sheetAddressTransform = useAppStore(
    (s) =>
      s.workspace.sheets.find((sh) => sh.sheetId === sheetId)
        ?.addressTransform ?? null,
  );
  const setSheetAddressTransform = useAppStore(
    (s) => s.setSheetAddressTransform,
  );
  // 地址变换贡献：按当前表的协议列出已激活的实现。
  const addressTransformContributions =
    usePluginContributions<AddressTransformContribution>(
      host,
      "addressTransform",
    );
  // 活动协议：TCP 连接时工具栏值语义为 Unit ID（label 随之切换）；
  // 未连接/RTU 时恒为从站地址。
  const activeProtocol =
    host !== null && host !== undefined && connectionState === "connected"
      ? host.getCommProperties().protocol
      : "rtu";
  const availableTransforms = addressTransformContributions.filter(({ payload }) => {
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((entry) => entry.sheetId === sheetId);
    return (
      payload.protocol === activeProtocol ||
      (sheet !== undefined &&
        host != null &&
        payload.protocol === requestRouteForSheet(host, sheet).protocol)
    );
  });

  const handleReadAll = async (): Promise<void> => {
    if (
      host === null ||
      host === undefined ||
      !isCommunicationAvailable(useAppStore.getState().connectionState)
    ) {
      return;
    }
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((candidate) => candidate.sheetId === sheetId);
    if (sheet === undefined || sheetRouteError(host, sheet)) return;
    const seq = ++readAllSeqRef.current;
    setReadAllRunning(true);
    const handle = host.readAllRows(
      sheet.rows.map((row) => ({
        key: row.rowId,
        sheetId,
        address:
          rowDataTypeError(
            sheet.type,
            row,
            useAppStore.getState().dataTypeResolver,
            sheet.addressLayout,
          ) !== null
            ? null
            : (row.addressValue?.value ?? null),
        // 多寄存器范围行：一次 FC03 批量读取全部连续寄存器。
        ...(row.registerCount > 1 ? { quantity: row.registerCount } : {}),
      })),
      requestRouteForSheet(host, sheet),
    );
    readAllHandleRef.current = handle;
    const result = await handle.promise;
    if (result.ok) {
      appendMessage({
        timestamp: Date.now(),
        level: "info",
        messageKey: "table.batchSummary",
        params: {
          success: result.value.successCount,
          failure: result.value.failureCount,
          skipped: result.value.skippedCount,
          cancelled: result.value.cancelledCount,
        },
        detail: null,
      });
      // 全局提示：富内容展示批次统计（成功/失败/跳过/取消 + 耗时），
      // 与底部面板消息并存；content 为 ReactNode，AntApp 上下文内渲染（i18n 可用）。
      message.open({
        content: <ReadAllResultMessage summary={result.value} />,
        duration: 5,
      });
    } else {
      // 批次整体失败（如未连接）：给出明确提示；逐行失败经轮询结果通道标记状态点。
      appendMessage({
        timestamp: Date.now(),
        level: "error",
        messageKey: "messages.readAllFailed",
        params: { detail: result.error.code },
        detail: result.error.code,
      });
    }
    // 竞态守卫：仅最新一次读取负责收尾（取消后重新读取时，过期 promise 不干预新状态）。
    if (seq === readAllSeqRef.current) {
      setReadAllRunning(false);
      readAllHandleRef.current = null;
    }
  };

  /** 取消运行中的全表读取：立即退出运行态，宿主导致 promise 落定后不再改状态。 */
  const handleCancelReadAll = (): void => {
    readAllHandleRef.current?.cancel();
    readAllSeqRef.current += 1;
    readAllHandleRef.current = null;
    setReadAllRunning(false);
  };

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
      flexRef.current?.querySelector<HTMLElement>(
        ".ant-table-tbody-virtual-holder",
      ) ?? null;
  }, [stopDragScroll]);
  const handleDragMove = useCallback(
    ({ activatorEvent, delta }: DragMoveEvent): void => {
      const holder = dragScrollRef.current.el;
      if (holder === null || holder === undefined) return;
      const rect = holder.getBoundingClientRect();
      const startY =
        activatorEvent instanceof MouseEvent ? activatorEvent.clientY : 0;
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

  const selectedIds = useMemo(() => new Set(selectedRowIds), [selectedRowIds]);

  /** 行级右键（仅首列抓手触发）：阻止默认菜单；目标行不在选中集合时先单选它，再由 Dropdown 弹出菜单。 */
  const handleRowContextMenu = (
    rowId: RowId,
    event: React.MouseEvent,
  ): void => {
    event.preventDefault();
    if (!selectedIds.has(rowId)) {
      setSelectedRowIds([rowId]);
    }
    setCellTarget(null);
    setMenuRowId(rowId);
  };

  /** 行级右键冒泡拦截：仅当单元格层未处理（非 drag 列）时 stopPropagation，
   * 阻止事件到达 Dropdown 的 contextMenu trigger——rc-trigger 会无条件 preventDefault，
   * 吞掉浏览器原生右键菜单；drag 列已在单元格层 preventDefault + 打开菜单（defaultPrevented=true），
   * 放行冒泡让 rc-trigger 记录鼠标点坐标（alignPoint 定位弹出层到右键位置）。 */
  const handleRowContextMenuBubble = (event: React.MouseEvent): void => {
    if (!event.defaultPrevented) {
      event.stopPropagation();
    }
  };

  // 行级 memo 下 <tr> 的事件闭包可能因 React.memo 跳渲染而滞后，
  // 通过 ref 始终指向最新处理器，避免陈旧闭包（与 keydownRef 同模式）。
  const rowHandlersRef = useRef<{
    onRowContextMenu: (rowId: RowId, event: React.MouseEvent) => void;
    onRowContextMenuBubble: (event: React.MouseEvent) => void;
  }>({
    onRowContextMenu: () => {},
    onRowContextMenuBubble: () => {},
  });
  useEffect(() => {
    rowHandlersRef.current = {
      onRowContextMenu: handleRowContextMenu,
      onRowContextMenuBubble: handleRowContextMenuBubble,
    };
  });

  const lastSelectedRowId =
    selectedRowIds.length > 0
      ? (selectedRowIds[selectedRowIds.length - 1] ?? null)
      : null;

  /** 读取选中行（F8）：与 ReadCell 按钮同一路径（row-io.readRowById），逐行执行。 */
  const handleReadSelectedRows = (): void => {
    if (
      host === null ||
      host === undefined ||
      !isCommunicationAvailable(useAppStore.getState().connectionState)
    ) {
      return;
    }
    for (const rowId of selectedRowIds) {
      void readRowById(host, rowId, { updateRow, recordManualResult });
    }
  };

  /** 写入选中行（Ctrl+Shift+Enter）：与 WriteCell 按钮同一路径（row-io.writeRowById）。 */
  const handleWriteSelectedRows = (): void => {
    if (
      host === null ||
      host === undefined ||
      !isCommunicationAvailable(useAppStore.getState().connectionState)
    ) {
      return;
    }
    for (const rowId of selectedRowIds) {
      void writeRowById(host, sheetId, rowId, {
        updateRow,
        recordManualResult,
        appendMessage,
      });
    }
  };

  /** 轮询启停（Alt+P）：切换选中行的 WP（与 WP 开关同一 store 动作 setPollingEnabled）。 */
  const togglePollingSelected = (): void => {
    const state = useAppStore.getState();
    if (!isCommunicationAvailable(state.connectionState)) return;
    const sheet = state.workspace.sheets.find((sh) => sh.sheetId === sheetId);
    for (const rowId of selectedRowIds) {
      const row = sheet?.rows.find((r) => r.rowId === rowId);
      if (row !== undefined) {
        setPollingEnabled(rowId, !row.pollingEnabled);
      }
    }
  };

  /** 方向键移动选中行（↑/↓）：沿表格渲染行顺序把选中行替换为相邻行（轻量，替换单选）。 */
  const handleArrowMoveSelection = (delta: 1 | -1): void => {
    if (visibleRows.length === 0) return;
    const current =
      selectedRowIds.length > 0
        ? (selectedRowIds[selectedRowIds.length - 1] ?? null)
        : null;
    const currentIndex =
      current !== null ? visibleRows.findIndex((r) => r.rowId === current) : -1;
    let nextIndex: number;
    if (currentIndex === -1) {
      nextIndex = delta === 1 ? 0 : visibleRows.length - 1;
    } else {
      nextIndex = Math.min(
        visibleRows.length - 1,
        Math.max(0, currentIndex + delta),
      );
    }
    const nextRow = visibleRows[nextIndex];
    if (nextRow !== undefined) {
      setSelectedRowIds([nextRow.rowId]);
    }
  };

  /**
   * 行级键盘：窗口级监听，仅在焦点不在单元格输入控件时触发（避免与单元格编辑/addressDraft 冲突），
   * 且仅作用于当前活动表（多标签页只响应一张表）。
   */
  const handleGlobalKeyDown = (event: KeyboardEvent): void => {
    // 弹窗打开时抑制快捷键（与 app 级 useGlobalShortcuts 同规则）：避免与弹窗内控件冲突。
    if (isAnyModalOpen() || openMenu || adjustOpen) return;
    // 活动表在事件回调时实时读取（不经响应式订阅）：多标签页下避免全部表因
    // activeSheetId 变化而重渲染（Tab 切换卡顿根因之一）。
    const store = useAppStore.getState();
    if (sheetId !== (store.activeSheetId ?? store.workspace.activeSheetId)) {
      return;
    }
    const target = event.target;
    // 仅忽略文本类编辑控件（单元格输入/备注/下拉/可编辑单元格非编辑态按钮），避免与编辑冲突；
    // 复选框/开关/按钮等选择控件不拦截快捷键（选中后可直接 Delete/Ctrl+C 等）。
    if (isTextInputTarget(target)) {
      return;
    }
    if (
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      (event.key === "PageUp" || event.key === "PageDown")
    ) {
      const targetNode = target instanceof Node ? target : null;
      const targetInTable =
        targetNode !== null && flexRef.current?.contains(targetNode) === true;
      const targetIsDocument =
        target === document.body || target === document.documentElement;
      const holder = flexRef.current?.querySelector<HTMLElement>(
        ".ant-table-tbody-virtual-holder",
      );
      const table = tableRef.current;
      if (
        (targetInTable ||
          (targetIsDocument && tableKeyboardScrollRef.current)) &&
        holder !== null &&
        holder !== undefined &&
        table !== null
      ) {
        tableKeyboardScrollRef.current = true;
        const pageDistance = Math.max(
          rowHeight,
          holder.clientHeight - rowHeight,
        );
        const direction = event.key === "PageDown" ? 1 : -1;
        if (queueTableScrollRef.current(direction * pageDistance)) {
          event.preventDefault();
          return;
        }
      }
    }
    if (event.key === "Escape") {
      setCellTarget(null);
      setMenuRowId(null);
      return;
    }
    // ---- 新增快捷键（PRD §8.3 P1，注册表驱动：keyboard/shortcuts.ts TABLE_SHORTCUTS）----
    if (matchesShortcut(event, tableShortcut("readAll").combo)) {
      event.preventDefault();
      if (readAllRunning) {
        handleCancelReadAll();
      } else if (communicationAvailable) {
        void handleReadAll();
      }
      return;
    }
    if (matchesShortcut(event, tableShortcut("readSelected").combo)) {
      event.preventDefault();
      if (communicationAvailable) {
        handleReadSelectedRows();
      }
      return;
    }
    if (matchesShortcut(event, tableShortcut("writeSelected").combo)) {
      event.preventDefault();
      if (communicationAvailable) {
        handleWriteSelectedRows();
      }
      return;
    }
    if (matchesShortcut(event, tableShortcut("togglePolling").combo)) {
      event.preventDefault();
      if (communicationAvailable) {
        togglePollingSelected();
      }
      return;
    }
    if (matchesShortcut(event, tableShortcut("restoreColumnLayout").combo)) {
      event.preventDefault();
      fitColumns();
      return;
    }
    // 方向键行导航（↑/↓）：仅纯方向键（无修饰键），焦点在表格体内且非编辑态时移动选中行。
    const plainArrow =
      !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    if (plainArrow && !isArrowNavigationBlocked(target)) {
      if (event.key === "ArrowUp") {
        event.preventDefault();
        handleArrowMoveSelection(-1);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        handleArrowMoveSelection(1);
        return;
      }
    }
    const mod = event.ctrlKey || event.metaKey;
    if (event.key === "Delete") {
      if (selectedRowIds.length > 0) {
        event.preventDefault();
        deleteSelectedRows(sheetId);
      }
      return;
    }
    if (event.altKey && event.key === "ArrowUp") {
      event.preventDefault();
      moveSelectedRows(sheetId, "up");
      return;
    }
    if (event.altKey && event.key === "ArrowDown") {
      event.preventDefault();
      moveSelectedRows(sheetId, "down");
      return;
    }
    if (mod) {
      const key = event.key.toLowerCase();
      // 撤销/重做（TECH_DESIGN §24.4）：Ctrl+Z 撤销、Ctrl+Shift+Z / Ctrl+Y 重做。
      // 与浏览器原生文本撤销区分：仅当焦点不在文本输入控件时触发（上方已守卫）。
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          store.redo();
        } else {
          store.undo();
        }
        return;
      }
      if (key === "y") {
        event.preventDefault();
        store.redo();
        return;
      }
      if (key === "c") {
        event.preventDefault();
        copySelectedRows(sheetId);
        return;
      }
      if (key === "x") {
        event.preventDefault();
        cutSelectedRows(sheetId);
        return;
      }
      if (key === "v") {
        event.preventDefault();
        void pasteRows(sheetId, lastSelectedRowId);
        return;
      }
      if (key === "i") {
        event.preventDefault();
        if (lastSelectedRowId !== null) {
          insertRowAfter(sheetId, lastSelectedRowId);
        } else {
          addRow(sheetId);
        }
        return;
      }
    }
  };

  // 通过 ref 读取最新 handler：每次渲染后在 effect 中更新，窗口监听只绑定一次。
  const keydownRef = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keydownRef.current = handleGlobalKeyDown;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      keydownRef.current(event);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const traceWindowOpen = useAppStore(
    (s) => menuRowId !== null && s.traceWindows[menuRowId] !== undefined,
  );
  const menuRow = rows.find((row) => row.rowId === menuRowId);
  const traceDisabledReason =
    menuRow === undefined || traceWindowOpen
      ? null
      : traceUnavailableReason(menuRow);
  const rowMenuActions: RowMenuActions = {
    onOpenTrace: (rowId) => {
      setMenuRowId(null);
      useAppStore.getState().openTraceWindow(rowId);
    },
    onInsertAbove: (rowId) => insertRowBefore(sheetId, rowId),
    onInsertBelow: (rowId) => insertRowAfter(sheetId, rowId),
    onMoveUp: () => moveSelectedRows(sheetId, "up"),
    onMoveDown: () => moveSelectedRows(sheetId, "down"),
    onCopy: () => copySelectedRows(sheetId),
    onCut: () => cutSelectedRows(sheetId),
    onPaste: () => void pasteRows(sheetId, menuRowId),
    onDelete: () => deleteSelectedRows(sheetId),
  };

  const cellMenu: MenuProps = {
    items: cellTarget
      ? [
          { key: "copy", label: t("table.copy") },
          ...(cellTarget.canClear
            ? [{ key: "cut", label: t("table.cut") }]
            : []),
          ...(cellTarget.replace
            ? [{ key: "paste", label: t("table.paste") }]
            : []),
          ...(cellTarget.canClear
            ? [{ key: "clear", label: t("panel.clear") }]
            : []),
        ]
      : [],
    onClick: async ({ key }) => {
      if (!cellTarget) return;
      setCellTarget(null);
      if (key === "clear") {
        cellTarget.replace?.("");
        return;
      }
      if (!host || !hasPlatformCapability(host.capabilities, "clipboard")) {
        message.error(t("errors.clipboardUnavailable"));
        return;
      }
      const owner = useAppStore.getState().workspace.workspaceId;
      const isCurrentTarget = () => {
        const state = useAppStore.getState();
        return (
          state.workspace.workspaceId === owner &&
          (state.activeSheetId ?? state.workspace.activeSheetId) === sheetId
        );
      };
      if (key === "paste") {
        const result = await host.readTextFromClipboard();
        if (!result.ok || result.value === null)
          message.error(t("errors.clipboardUnavailable"));
        else if (
          isCurrentTarget() &&
          cellTarget.replace?.(result.value) === false
        )
          message.error(t("table.typePasteInvalid"));
      } else {
        const result = await host.copyTextToClipboard(cellTarget.text);
        if (!result.ok) message.error(t("errors.clipboardUnavailable"));
        else if (key === "cut" && isCurrentTarget()) cellTarget.replace?.("");
      }
    },
  };

  const rowMenuItems =
    menuRowId === null
      ? []
      : buildRowMenuItems(
          t,
          {
            rowId: menuRowId,
            selectionCount: selectedRowIds.length,
            traceDisabledReason,
          },
          rowMenuActions,
        );

  /** 拖拽列宽回调：钳制到该列 minWidth 后写入本地 colWidths（拖拽过程实时生效）。 */
  const handleResize = useCallback(
    (key: React.Key) =>
      (_event: MouseEvent, data: ResizeCallbackData): void => {
        const columnKey = String(key);
        const next = {
          ...colWidthsRef.current,
          [columnKey]: clampColumnWidth(columnKey, data.size.width),
        };
        colWidthsRef.current = next;
        setColWidths(next);
      },
    [],
  );

  /** 拖拽结束（mouseup）一次性提交到 store：workspace 变更 → 自动保存（IndexedDB）。
   *  提交 ref 镜像值，避免 setState 异步时序丢最后一段宽度；本表列宽只由本组件写入。
   *  工厂形式（与 handleResize 同款）：返回的回调在事件中才读 ref，避免 react-hooks/refs
   *  把「读 ref 的函数」当作 render 期直传（经 onHeaderCell 透传会被静态规则误报）。 */
  const makeCommitColWidths = useCallback(
    () => () => {
      setSheetColumnWidths(sheetId, colWidthsRef.current);
    },
    [setSheetColumnWidths, sheetId],
  );

  const [lastAddressSort, setLastAddressSort] = useState<{
    descending: boolean;
    orderedRows: ReadonlyArray<Pick<RegisterRow, "rowId" | "addressDraft">>;
  } | null>(null);
  // Undo, manual moves, and edits can change the order after a one-time sort.
  const addressDescending = useMemo(() => {
    if (!lastAddressSort || lastAddressSort.orderedRows.length !== rows.length)
      return null;
    const unchanged = rows.every((row, index) => {
      const previous = lastAddressSort.orderedRows[index];
      return (
        previous?.rowId === row.rowId &&
        previous.addressDraft === row.addressDraft
      );
    });
    return unchanged ? lastAddressSort.descending : null;
  }, [rows, lastAddressSort]);
  const sortByAddress = useCallback(() => {
    const descending = addressDescending === false;
    useAppStore.getState().sortRowsByAddress(sheetId, descending);
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === sheetId);
    if (sheet) {
      setLastAddressSort({
        descending,
        orderedRows: sheet.rows.map(({ rowId, addressDraft }) => ({
          rowId,
          addressDraft,
        })),
      });
    }
  }, [addressDescending, sheetId]);

  const baseColumns = useMemo<ColumnType<RegisterRow>[]>(
    () =>
      ([
      {
        title: t("table.no"),
        key: "no",
        // 宽度自适应：No 单元格 = antd 树形展开图标（范围行「加号按钮」）
        // + 行号，按本表最大行号位数计算，保证单行完整显示（固定宽 40 时两位数换行撑高行）。
        // 仍属 FIXED_WIDTH_COLUMNS：不可表头拖拽。
        width: computeNoColumnWidth(maxOrder),
        align: "center",
        className: "register-table__cell--no",
        render: (_, row) =>
          isVirtualRow(row) ? null : <NoCell order={row.order} />,
      },
      {
        title: t("table.name"),
        key: "name",
        width: 150,
        className: "register-table__cell--label",
        // 单行不换行 + 超长省略 + hover title（框架列级 ellipsis，表头/正文统一生效）。
        ellipsis: true,
        render: (_, row) => {
          return (
            <DeferredCellLabel
              row={row}
              column="name"
              radix={registerRadix}
              tableType={tableTypeTitle}
            >
              {(ariaLabel) =>
                isVirtualBitRow(row) ? (
                  <BitNameCell
                    row={row}
                    writable={sheetWritable}
                    ariaLabel={ariaLabel}
                  />
                ) : isVirtualChildRow(row) ? (
                  <ChildNameCell row={row} ariaLabel={ariaLabel} />
                ) : (
                  <NameCell
                    rowId={row.rowId}
                    name={row.name}
                    ariaLabel={ariaLabel}
                  />
                )
              }
            </DeferredCellLabel>
          );
        },
      },
      ...(pluginAlias !== undefined && addressAliasHandlers !== null
        ? [
            {
              title: addressAliasTitle ?? pluginAlias.titleKey,
              key: "addressAlias",
              width: 140,
              className:
                "register-table__cell--label register-table__cell--mono",
              ellipsis: true,
              render: (_, row) => {
                if (isVirtualRow(row)) return null;
                const formatted =
                  row.registerCount === 1 && row.addressValue !== null
                    ? addressAliasHandlers.format(row.addressValue.value, {
                        bits: addressLayout?.bits ?? 16,
                      })
                    : null;
                return (
                  <DeferredCellLabel
                    row={row}
                    column="addressAlias"
                    radix={registerRadix}
                    tableType={tableTypeTitle}
                    columnLabel={addressAliasTitle ?? pluginAlias.titleKey}
                  >
                    {(ariaLabel) => (
                      <AddressAliasCell
                        rowId={row.rowId}
                        aliasId={pluginAlias.id}
                        value={formatted?.ok ? formatted.value : ""}
                        disabled={row.registerCount !== 1}
                        ariaLabel={ariaLabel}
                      />
                    )}
                  </DeferredCellLabel>
                );
              },
            } satisfies ColumnType<RegisterRow>,
          ]
        : []),
      {
        title: (
          <TruncatedText
            className="register-table__column-title"
            text={`${addressMainLabel}[${addressRadixLabel}]`}
          >
            {addressMainLabel}
            <small className="register-table__radix-note">
              [{addressRadixLabel}]
            </small>
            <DownOutlined className="register-table__address-sort" aria-hidden />
          </TruncatedText>
        ),
        key: "address",
        // 默认宽 144：等宽字体下表头 "Address[DEC]" 单行完整显示，且与 Name(150) 视觉协调。
        // 拖拽仍可自由调整（minWidth 80），此值仅默认宽度。
        width: 144,
        align: "left",
        className: "register-table__cell--label register-table__cell--mono",
        // 单行不换行 + 超长省略 + hover title（框架列级 ellipsis，表头/正文统一生效）。
        ellipsis: true,
        render: (_, row) => {
          if (isVirtualBitRow(row)) {
            return <BitRegisterCell row={row} radix={registerRadix} />;
          }
          if (isVirtualChildRow(row)) {
            return <ChildAddressCell row={row} radix={registerRadix} />;
          }
          return (
            <DeferredCellLabel
              row={row}
              column="address"
              radix={registerRadix}
              tableType={tableTypeTitle}
              columnLabel={addressColumnLabel}
            >
              {(ariaLabel) => (
                <RegisterCell
                  rowId={row.rowId}
                  addressDraft={row.addressDraft}
                  ariaLabel={ariaLabel}
                  {...(cellValidationErrors[`${row.rowId}:address`] !==
                  undefined
                    ? { error: cellValidationErrors[`${row.rowId}:address`] }
                    : {})}
                />
              )}
            </DeferredCellLabel>
          );
        },
      },
      {
        title: t("table.wp"),
        key: "wp",
        width: 56,
        align: "center",
        render: (_, row) =>
          isVirtualRow(row) ? null : (
            <WpCell
              rowId={row.rowId}
              rowNumber={row.order}
              addressDraft={row.addressDraft}
              pollingEnabled={row.pollingEnabled}
              hasAddress={row.addressValue !== null && (!addressLayout?.scalarTypes || !rowDataTypeError(sheetType, row, dataTypeResolver, addressLayout))}
              communicationReasonId={communicationReasonId}
            />
          ),
      },
      {
        title: t("table.read"),
        key: "read",
        width: 64,
        align: "center",
        render: (_, row) =>
          isVirtualRow(row) ? null : (
            <ReadCell
              rowId={row.rowId}
              rowNumber={row.order}
              addressDraft={row.addressDraft}
              hasAddress={row.addressValue !== null}
              typeCountValid={
                rowDataTypeError(sheetType, row, dataTypeResolver, addressLayout) === null
              }
              communicationReasonId={communicationReasonId}
            />
          ),
      },
      {
        title: t("table.data"),
        key: "data",
        width: 124,
        align: "right",
        className: "register-table__cell--reading register-table__cell--mono",
        // 单行不换行 + 超长省略 + hover title（框架列级 ellipsis，表头/正文统一生效）。
        ellipsis: true,
        render: (_, row) => {
          return (
            <DeferredCellLabel
              row={row}
              column="data"
              radix={registerRadix}
              tableType={tableTypeTitle}
            >
              {(ariaLabel) =>
                isVirtualBitRow(row) ? (
                  <BitDataCell
                    row={row}
                    writable={sheetWritable}
                    ariaLabel={ariaLabel}
                  />
                ) : isVirtualChildRow(row) ? (
                  <ChildDataCell row={row} ariaLabel={ariaLabel} />
                ) : (
                  <DataCell
                    sheetType={sheetType}
                    dataType={row.dataType}
                    registerCount={row.registerCount}
                    rowId={row.rowId}
                    cellText={row.cellText}
                    ariaLabel={ariaLabel}
                    {...(cellValidationErrors[`${row.rowId}:data`] !== undefined
                      ? { error: cellValidationErrors[`${row.rowId}:data`] }
                      : {})}
                  />
                )
              }
            </DeferredCellLabel>
          );
        },
      },
      ...(sheetWritable
        ? [
            {
              title: t("table.write"),
              key: "write",
              width: 64,
              align: "center",
              render: (_, row) =>
                isVirtualRow(row) ? null : (
                  <WriteCell
                    sheetId={sheetId}
                    writable={sheetWritable}
                    rowId={row.rowId}
                    rowNumber={row.order}
                    addressDraft={row.addressDraft}
                    hasAddress={row.addressValue !== null}
                    typeCountValid={
                      rowDataTypeError(sheetType, row, dataTypeResolver, addressLayout) === null
                    }
                    communicationReasonId={communicationReasonId}
                  />
                ),
            } satisfies ColumnType<RegisterRow>,
          ]
        : []),
      ...(coreTableTypeMeta(sheetType)?.bitValue
        ? []
        : [
            {
              title: t("table.type"),
              key: "type",
              width: 180,
              align: "center",
              className: "register-table__cell--center",
              render: (_, row) => {
                if (isVirtualBitRow(row)) return null;
                return (
                  <div className="register-table__type-controls">
                    <div className="register-table__type-control">
                      {isVirtualChildRow(row) ? (
                        <ChildTypeCell row={row} sheetType={sheetType} />
                      ) : (
                        <TypeCell
                          layout={addressLayout}
                          addressDraft={row.addressDraft}
                          addressValue={row.addressValue}
                          registers={row.registers}
                          sheetType={sheetType}
                          rowId={row.rowId}
                          dataType={row.dataType}
                          registerCount={row.registerCount}
                        />
                      )}
                    </div>
                  </div>
                );
              },
            } satisfies ColumnType<RegisterRow>,
          ]),
      {
        title: t("table.comment"),
        key: "comment",
        className: "register-table__cell--label",
        // 单行不换行 + 超长省略 + hover title（框架列级 ellipsis，表头/正文统一生效）。
        ellipsis: true,
        render: (_, row) => {
          return (
            <DeferredCellLabel
              row={row}
              column="comment"
              radix={registerRadix}
              tableType={tableTypeTitle}
            >
              {(ariaLabel) =>
                isVirtualBitRow(row) ? (
                  <BitCommentCell
                    row={row}
                    writable={sheetWritable}
                    ariaLabel={ariaLabel}
                  />
                ) : isVirtualChildRow(row) ? (
                  <ChildCommentCell row={row} ariaLabel={ariaLabel} />
                ) : (
                  <CommentCell
                    rowId={row.rowId}
                    comment={row.comment}
                    ariaLabel={ariaLabel}
                  />
                )
              }
            </DeferredCellLabel>
          );
        },
      },
      ] as ColumnType<RegisterRow>[]).filter(
        (column) =>
          !(pluginTable?.hiddenColumns ?? []).includes(String(column.key)),
      ),
    [
      t,
      addressLayout,
      registerRadix,
      cellValidationErrors,
      sheetId,
      maxOrder,
      sheetWritable,
      sheetType,
      dataTypeResolver,
      tableTypeTitle,
      communicationReasonId,
      pluginAlias,
      addressAliasHandlers,
      addressAliasTitle,
      addressColumnLabel,
      addressMainLabel,
      addressRadixLabel,
      pluginTable?.hiddenColumns,
    ],
  );
  function fitColumns(): void {
    const root = flexRef.current;
    if (!root) return;
    if (!tableReady || root.querySelector("th[data-column-key]") === null) {
      pendingFitRef.current = true;
      return;
    }
    const typeContributions =
      host?.pluginRegistry?.getContributions<DataTypeContribution>(
        "dataType",
      ) ?? [];
    const widths = fitRegisterColumns({
      columns: baseColumns.map((column) => ({
        key: String(column.key),
        title:
          typeof column.title === "string"
            ? column.title
            : t(
                registerRadix === "hex"
                  ? "table.addressHex"
                  : "table.addressDec",
              ),
      })),
      rows: visibleRows,
      expanded: new Set(
        searchResult
          ? (searchExpandedKeys ?? searchResult.expandedKeys)
          : expandedKeys,
      ),
      root,
      radix: registerRadix,
      t,
      typeCaption: (type) => {
        const scalar = addressLayout?.scalarTypes?.find(option => option.type === type);
        if (scalar) return scalar.label;
        const key =
          dataTypeLabelKey(type) ??
          typeContributions.find(({ payload }) => payload.id === type)?.payload
            .titleKey;
        return registerTypeCaption(
          key && i18n.exists(key) ? t(key) : type,
          type,
        );
      },
      ...(addressAliasHandlers !== null
        ? {
            addressAliasText: (row: RegisterRow) => {
              if (row.registerCount !== 1 || row.addressValue === null)
                return "";
              const formatted = addressAliasHandlers.format(
                row.addressValue.value,
                { bits: addressLayout?.bits ?? 16 },
              );
              return formatted.ok ? formatted.value : "";
            },
          }
        : {}),
    });
    setColWidths(widths);
    colWidthsRef.current = widths;
    setSheetColumnWidths(sheetId, widths);
  }
  // 表体在首帧后才挂载（deferBody），此间表头还不存在、无法测量。此时只记下请求，
  // 等表体挂载后的下一次渲染再执行，避免把各列写成最小宽度。
  useEffect(() => {
    if (!tableReady || !pendingFitRef.current) return;
    pendingFitRef.current = false;
    fitColumns();
  });
  const columns = useMemo<ColumnsType<RegisterRow>>(
    () =>
      applyColumnOrder(baseColumns, columnOrder).map((col) => {
        const key = col.key !== undefined ? String(col.key) : undefined;
        const fixed = key !== undefined && FIXED_WIDTH_COLUMNS.has(key);
        // 窄屏（移动布局）**不做任何列固定**（用户决策）：
        // 固定列在多列间横滑时占用可视宽度、且与触摸横滑手势争抢，
        // 故移动端与桌面保持一致（都不固定）。
        const width = key && colWidths[key] !== undefined
          ? clampColumnWidth(key, colWidths[key])
          : col.width;
        const onHeaderCell = (
          column: ColumnType<RegisterRow>,
        ): ResizeHeaderCellProps => {
          const headerWidth = column.width ?? width;
          const cellWidth = typeof headerWidth === "number" ? headerWidth : undefined;
          // 移动端禁用列宽调整（触摸下 mouse-only 手柄不可用且易误触）。
          const resizable =
            !fixed && cellWidth !== undefined && !isMobileLayout;
          const onResize =
            resizable && column.key !== undefined
              ? handleResize(column.key)
              : undefined;
          return {
            "data-column-key": String(column.key),
            ...(key === "address" ? {
              onClick: sortByAddress,
              tabIndex: 0,
              "aria-sort": addressDescending === null ? "none" : addressDescending ? "descending" : "ascending",
              onKeyDown: (event: React.KeyboardEvent<HTMLTableCellElement>) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  sortByAddress();
                }
              },
            } as const : {}),
            ...(resizable ? { width: cellWidth } : {}),
            ...(onResize !== undefined ? { onResize } : {}),
            ...(resizable ? { onResizeEnd: makeCommitColWidths() } : {}),
          };
        };
        return {
          ...col,
          ...(width !== undefined && key !== "comment" ? { width } : {}),
          // 表头文字：仅被截断时悬停提示完整名称。包成元素后 rc-table 不再把字符串写入原生 title。
          ...(typeof col.title === "string" && col.title !== ""
            ? { title: <TruncatedText className="register-table__column-title" text={col.title} /> }
            : {}),
          onHeaderCell,
          onCell: (record, index) => ({
            ...col.onCell?.(record, index),
            "data-column-key": key,
          }),
        };
      }),
    [
      baseColumns,
      sortByAddress,
      addressDescending,
      colWidths,
      columnOrder,
      handleResize,
      makeCommitColWidths,
      isMobileLayout,
    ],
  );
  // 抓手列固定宽度，备注列弹性铺满，同时预留可扫读的文本宽度。
  const tableScrollWidth = columns.reduce(
    (width, column) => width + (typeof column.width === "number" ? column.width : (colWidths.comment ?? 144)),
    GRIP_COLUMN_WIDTH,
  );
  useEffect(() => {
    if (!tableReady) return;
    // 先提交最终列宽，再分批恢复行控件，避免窄屏逐批加列导致整表横移。
    markUiStartup("table-columns-ready");
    deferredCellRenderStore.setScrolling(false);
  }, [tableReady, deferredCellRenderStore]);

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
    useSensor(KeyboardSensor, { keyboardCodes: { start: [KeyboardCode.Enter], end: [KeyboardCode.Enter], cancel: [KeyboardCode.Esc] } }),
  );

  // 列默认顺序的 key（columnOrder 为 null 时使用；列集合固定，标题变化不影响 key 顺序）。
  const defaultColumnKeys = useMemo(
    () => baseColumns.map((col) => String(col.key)),
    [baseColumns],
  );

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
      state.setSheetColumnOrder(
        sheetId,
        arrayMove(currentOrder, activeIndex, overIndex),
      );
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
          <SortableContext
            items={columnKeys}
            strategy={horizontalListSortingStrategy}
          >
            <thead {...props} />
          </SortableContext>
        </DndContext>
      );
    };
    return HeaderWrapper;
  }, [sheetId, columnSensors, defaultColumnKeys, handleColumnDragEnd]);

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
    const ChildRow = forwardRef<HTMLElement, MemoTableRowProps>(
      function ChildRow(props, ref) {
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
      },
    );
    ChildRow.displayName = "RegisterTableChildRow";

    const MemoizedTr = memo(
      forwardRef<HTMLElement, MemoTableRowProps>(
        function RegisterTableRow(props, ref) {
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
        },
      ),
      (prev, next) =>
        prev._record === next._record &&
        prev._index === next._index &&
        // 选中集合变化时全行重渲染（刷新 rowSelection 复选框闭包，保证多选正确）。
        prev._selection === next._selection &&
        // 列顺序变化时全行重渲染（body 单元格顺序必须跟随表头；列宽拖拽不改变签名）。
        prev._colOrder === next._colOrder &&
        // 虚拟表会复用记录并改变绝对定位样式；必须比较值，不能比较对象引用。
        memoRowStyleSignature(prev.style) ===
          memoRowStyleSignature(next.style) &&
        // 选中/悬停类通过 className（字符串按值比较）传递。
        prev.className === next.className,
    );
    MemoizedTr.displayName = "RegisterTableRow";
    return MemoizedTr;
  }, [virtualScrollingEnabled]);

  const hasAddressAdjust =
    availableTransforms.length > 0 || sheetAddressTransform?.enabled;
  const editItems: NonNullable<MenuProps["items"]> = [
    {
      key: "undo",
      label: <CommandLabel text={t("table.undo")} detail="Ctrl+Z" />,
      icon: <UndoOutlined />,
      disabled: !canUndo,
      onClick: undo,
    },
    {
      key: "redo",
      label: <CommandLabel text={t("table.redo")} detail="Ctrl+Y" />,
      icon: <RedoOutlined />,
      disabled: !canRedo,
      onClick: redo,
    },
    {
      key: "restoreColumns",
      label: (
        <CommandLabel
          text={t("table.restoreColumnLayout")}
          detail={tableShortcut("restoreColumnLayout").comboLabel}
        />
      ),
      icon: <ColumnWidthOutlined />,
      onClick: fitColumns,
    },
  ];
  const settingsItems: NonNullable<MenuProps["items"]> = [
    ...(addressLayout?.scalarTypes ? [] : [{
      key: "address",
      icon: <NumberOutlined />,
      popupClassName: "register-command-submenu",
      label: (
        <CommandLabel
          text={t("table.settingsAddress")}
          detail={t(
            registerRadix === "hex" ? "table.radixHex" : "table.radixDec",
          )}
        />
      ),
      children: (["dec", "hex"] as const).map((radix) => ({
        key: radix,
        label: t(radix === "dec" ? "table.radixDec" : "table.radixHex"),
        role: "menuitemradio" as const,
        "aria-checked": registerRadix === radix,
        icon: (
          <CheckOutlined
            style={{
              visibility: registerRadix === radix ? "visible" : "hidden",
            }}
          />
        ),
        onClick: () => {
          if (radix !== registerRadix) setSheetRegisterRadix(sheetId, radix);
        },
      })),
    }]),
    {
      key: "verify",
      icon: <CheckCircleOutlined />,
      popupClassName: "register-command-submenu",
      label: (
        <CommandLabel
          text={t("table.writeVerify")}
          detail={t(writeVerifyOptionLabel(writeVerifyValue), {
            ms: writeVerifyOptionMs(writeVerifyValue),
          })}
        />
      ),
      children: WRITE_VERIFY_OPTIONS.map(({ value, settings }) => ({
        key: `verify-${value}`,
        label: t(writeVerifyOptionLabel(value), {
          ms: writeVerifyOptionMs(value),
        }),
        role: "menuitemradio",
        "aria-checked": writeVerifyValue === value,
        icon: (
          <CheckOutlined
            style={{
              visibility: writeVerifyValue === value ? "visible" : "hidden",
            }}
          />
        ),
        onClick: () => {
          if (value !== writeVerifyValue)
            setSheetWriteVerify(sheetId, settings);
        },
      })),
    },
    ...(hasAddressAdjust
      ? [
          {
            key: "adjust",
            icon: <ControlOutlined />,
            label: t("table.addressAdjust"),
            onClick: () => setAdjustOpen(true),
          },
        ]
      : []),
  ];
  const selectionMenu: MenuProps = {
    items: [
      { key: "all", label: t("table.selectAllRows") },
      { key: "invert", label: t("table.invertRows") },
      { key: "none", label: t("table.clearSelection") },
      { key: "odd", label: t("table.selectOddRows") },
      { key: "even", label: t("table.selectEvenRows") },
    ],
    onClick: ({ key }) => {
      const selected = visibleRows.filter((row, index) => {
        switch (key) {
          case "all": return true;
          case "invert": return !selectedIds.has(row.rowId);
          case "odd": return index % 2 === 0;
          case "even": return index % 2 === 1;
          default: return false;
        }
      });
      setSelectedRowIds(selected.map((row) => row.rowId));
    },
  };
  const tableMenuItems: NonNullable<MenuProps["items"]> = [
    { type: "group", label: t("table.menuEdit"), children: editItems },
    { key: "import", label: t("table.importTable"), icon: <ImportOutlined />, disabled: true },
    { key: "export", label: t("table.exportTable"), icon: <ExportOutlined />, disabled: true },
    { type: "divider" },
    { type: "group", label: t("topbar.settings"), children: settingsItems },
  ];
  const transferItems: NonNullable<MenuProps["items"]> = [
    ...(!communicationAvailable && !readAllRunning
      ? [
          {
            key: "connect",
            icon: <ApiOutlined />,
            label: t("table.connectDevice"),
            onClick: () => setConnectionModalOpen(true),
          },
        ]
      : []),
    {
      key: "read",
      icon: readAllRunning ? <StopOutlined /> : <ReloadOutlined />,
      label: (
        <CommandLabel
          text={t(readAllRunning ? "table.cancelReadAll" : "topbar.readAll")}
          detail={tableShortcut("readAll").comboLabel}
        />
      ),
      disabled: !readAllRunning && !communicationAvailable,
      onClick: () => {
        if (readAllRunning) handleCancelReadAll();
        else void handleReadAll();
      },
    },
  ];
  const actionItems = toolbarActions.map((action) => {
    const canHandle =
      host?.pluginRegistry.canHandleToolbarAction(
        action.pluginId,
        action.payload.id,
        sheetType,
      ) ?? false;
    const disabledReason = !communicationAvailable
      ? t("table.connectBeforeCommunication")
      : host?.pluginRegistry.toolbarActionNeedsConfirmation(
            action.pluginId,
            action.payload.id,
          ) &&
          (!action.payload.confirmKey ||
            !i18n.exists(action.payload.confirmKey))
        ? t("plugins.missingConfirmation")
        : !canHandle
          ? t("plugins.toolbarActionPlaceholder")
          : null;
    const item = {
      key: JSON.stringify([action.pluginId, action.payload.id]),
      label: t(action.payload.titleKey),
      "data-testid": `plugin-toolbar-action-${action.payload.id}`,
      disabled: disabledReason !== null,
      ...(disabledReason
        ? { title: disabledReason, "aria-description": disabledReason }
        : {}),
      onClick: () => handlePluginToolbarAction(action),
    };
    return { placement: action.payload.placement, item };
  });
  const deviceItems = actionItems
    .filter(({ placement }) => placement !== "toolbar")
    .map(({ item }) => item);
  const directActions = actionItems.filter(({ placement }) => placement === "toolbar");
  const commMenuItems: NonNullable<MenuProps["items"]> = deviceItems.length
    ? [
        {
          type: "group",
          label: t("table.menuTransfer"),
          children: transferItems,
        },
        { type: "divider" },
        { type: "group", label: t("table.menuDevice"), children: deviceItems },
      ]
    : transferItems;

  return (
    <MobileNativeSelectContext.Provider value={isMobileLayout}>
      <Flex
        vertical
        style={
          {
            height: "100%",
            "--register-row-height": rowHeight + "px",
          } as React.CSSProperties
        }
        ref={flexRef}
        data-startup-hydrated={tableReady && tableBodyHeight > 0}
      >
        <header className="table-toolbar">
          <div className="register-table__summary" data-direct-actions={directActions.length > 0 || undefined}>
            <div className="table-heading">
              <strong title={tableTypeTitle}>{tableTypeTitle}</strong>
              <div className="table-heading__details">
                <span className="table-toolbar__slave">
                  <label htmlFor={slaveAddressInputId} className="table-toolbar__slave-label">
                    {activeProtocol === "tcp"
                      ? t("table.unitIdLabel")
                      : t("table.slaveAddressLabel")}
                  </label>
                  <Suspense
                    fallback={
                      <span className="table-toolbar__address-loading">
                        {slaveAddress}
                      </span>
                    }
                  >
                    <Select<number>
                      key={sheetId}
                      id={slaveAddressInputId}
                      size="small"
                      variant="borderless"
                      popupMatchSelectWidth
                      classNames={{ popup: { root: "table-address-popup" } }}
                      listItemHeight={addressOptionHeight}
                      listHeight={addressOptionHeight * 6}
                      styles={{ popup: { listItem: { height: addressOptionHeight } } }}
                      optionRender={({ value, label }) => (
                        <span className="table-address-option">
                          <span>{label}</span>
                          {value === slaveAddress && <CheckOutlined aria-hidden />}
                        </span>
                      )}
                      suffixIcon={<DownOutlined aria-hidden />}
                      aria-label={
                        activeProtocol === "tcp"
                          ? t("table.unitId")
                          : t("table.slaveAddress")
                      }
                      showSearch={{ optionFilterProp: "label" }}
                      options={SLAVE_ADDRESS_OPTIONS}
                      value={slaveAddress}
                      onChange={(value) => setSheetSlaveAddress(sheetId, value)}
                      className="table-toolbar__address-select"
                      title=""
                    />
                  </Suspense>
                </span>
                {selectedRowIds.length > 0 ? (
                  <span className="table-toolbar__info">
                    {t("table.rowsSelected", { count: selectedRowIds.length })}
                  </span>
                ) : null}
                <span
                  className="table-toolbar__info"
                  role="status"
                  data-row-count={rows.length}
                >
                  {query
                    ? t("table.searchCount", {
                        matched: visibleRows.length,
                        count: rows.length,
                      })
                    : t("table.rowCount", { count: rows.length })}
                </span>
              </div>
            </div>
            <Input
              className="register-table__search"
              role="searchbox"
              aria-label={t("table.searchRegisters")}
              placeholder={t("table.searchRegisters")}
              prefix={<SearchOutlined aria-hidden />}
              value={searchText}
              allowClear
              onChange={(event) => changeSearch(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Escape" &&
                  searchText &&
                  !event.nativeEvent.isComposing
                ) {
                  event.stopPropagation();
                  changeSearch("");
                }
              }}
            />
            <div
              className="table-toolbar__group"
              onPointerOverCapture={(event) => {
                setTouchMenu(event.pointerType === "touch");
                setKeyboardMenu(false);
              }}
              onClickCapture={(event) => setKeyboardMenu(event.detail === 0)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !openMenu) return;
                event.stopPropagation();
                // 二级菜单由 Menu 自身收起并把焦点送回父菜单项。
                if (event.target instanceof Element && event.target.closest(".register-command-submenu")) return;
                event.currentTarget.querySelector<HTMLButtonElement>(
                  'button[aria-expanded="true"]',
                )?.focus();
                setOpenMenu(null);
              }}
            >
              {directActions.map(({ item }) => (
                <Button
                  key={item.key}
                  data-testid={item["data-testid"]}
                  disabled={item.disabled}
                  title={item.title}
                  aria-description={item["aria-description"]}
                  onClick={item.onClick}
                >
                  {item.label}
                </Button>
              ))}
              <Dropdown
                {...menuInteraction}
                placement="bottomRight"
                destroyOnHidden
                open={openMenu === "table"}
                onOpenChange={(open) => changeCommandMenu("table", open)}
                classNames={{ root: "register-command-menu" }}
                menu={{
                  ...commandMenuProps,
                  items: tableMenuItems,
                  "aria-label": t("table.tableMenu"),
                }}
              >
                <Button
                  ref={tableMenuTriggerRef}
                  onPointerEnter={(event) => {
                    if (event.pointerType === "mouse") changeCommandMenu("table", true);
                  }}
                  icon={<TableOutlined aria-hidden />}
                  className="table-menu-trigger"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === "table"}
                >
                  <span>{t("table.tableMenu")}</span><DownOutlined aria-hidden />
                </Button>
              </Dropdown>
              <Dropdown
                {...menuInteraction}
                placement="bottomRight"
                destroyOnHidden
                open={openMenu === "communication"}
                onOpenChange={(open) =>
                  changeCommandMenu("communication", open)
                }
                classNames={{ root: "register-command-menu" }}
                menu={{
                  ...commandMenuProps,
                  items: commMenuItems,
                  "aria-label": t("table.commMenu"),
                }}
              >
                <Button
                  onPointerEnter={(event) => {
                    if (event.pointerType === "mouse") changeCommandMenu("communication", true);
                  }}
                  icon={
                    readAllRunning ? (
                      <LoadingOutlined spin aria-hidden />
                    ) : (
                      <SwapOutlined aria-hidden />
                    )
                  }
                  className="table-menu-trigger table-menu-trigger--comm"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === "communication"}
                >
                  <span>{t("table.commMenu")}</span><DownOutlined aria-hidden />
                </Button>
              </Dropdown>
            </div>
            {!communicationAvailable && (
              <span
                id={communicationReasonId}
                className="register-table__sr-only"
              >
                {t("table.connectBeforeCommunication")}
              </span>
            )}
          </div>
        </header>
        {hasAddressAdjust && (
          <Suspense fallback={null}>
            <AddressAdjustModal
              open={adjustOpen}
              destroyOnHidden
              title={t("table.addressAdjust")}
              footer={null}
              width={360}
              onCancel={() => setAdjustOpen(false)}
              focusable={{ focusTriggerAfterClose: false }}
              afterClose={() => tableMenuTriggerRef.current?.focus()}
            >
              <div className="table-toolbar__adjust">
                {sheetAddressTransform?.enabled &&
                  !availableTransforms.some(
                    ({ payload }) =>
                      payload.id === sheetAddressTransform.transformId,
                  ) && (
                    <span role="alert">
                      {t("errors.addressTransformInvalid")} (
                      {sheetAddressTransform.transformId})
                    </span>
                  )}
                <DeferredSelect
                  aria-label={t("table.addressAdjust")}
                  style={{ minWidth: 140 }}
                  value={
                    sheetAddressTransform?.enabled
                      ? sheetAddressTransform.transformId
                      : ""
                  }
                  options={[
                    {
                      value: "",
                      label: t("table.addressAdjustOff"),
                      title: "",
                    },
                    ...availableTransforms.map(({ payload }) => ({
                      value: payload.id,
                      label: payload.titleKey
                        ? t(payload.titleKey)
                        : payload.id,
                    })),
                  ]}
                  onChange={(id) => {
                    const transform = availableTransforms.find(
                      ({ payload }) => payload.id === id,
                    )?.payload;
                    setSheetAddressTransform(
                      sheetId,
                      transform === undefined
                        ? null
                        : {
                            transformId: transform.id,
                            enabled: true,
                            ...(transform.defaultConfig?.parameters
                              ? {
                                  parameters: {
                                    ...transform.defaultConfig.parameters,
                                  },
                                }
                              : {}),
                          },
                    );
                  }}
                />
                {sheetAddressTransform?.enabled
                  ? Object.entries(sheetAddressTransform.parameters ?? {}).map(
                      ([name, value]) => (
                        <label key={name}>
                          {name}
                          {typeof value === "boolean" ? (
                            <Checkbox
                              aria-label={name}
                              checked={value}
                              onChange={(event) => {
                                setSheetAddressTransform(sheetId, {
                                  ...sheetAddressTransform,
                                  parameters: {
                                    ...sheetAddressTransform.parameters,
                                    [name]: event.target.checked,
                                  },
                                });
                              }}
                            />
                          ) : typeof value === "number" ? (
                            <Suspense fallback={<span aria-hidden="true" />}>
                              <TransformNumberInput
                                aria-label={name}
                                value={value}
                                style={{ width: 96 }}
                                onChange={(next) => {
                                  if (
                                    typeof next !== "number" ||
                                    !Number.isFinite(next)
                                  )
                                    return;
                                  setSheetAddressTransform(sheetId, {
                                    ...sheetAddressTransform,
                                    parameters: {
                                      ...sheetAddressTransform.parameters,
                                      [name]: next,
                                    },
                                  });
                                }}
                              />
                            </Suspense>
                          ) : (
                            <Input
                              aria-label={name}
                              value={value}
                              style={{ width: 96 }}
                              onChange={(event) => {
                                setSheetAddressTransform(sheetId, {
                                  ...sheetAddressTransform,
                                  parameters: {
                                    ...sheetAddressTransform.parameters,
                                    [name]: event.target.value,
                                  },
                                });
                              }}
                            />
                          )}
                        </label>
                      ),
                    )
                  : null}
              </div>
            </AddressAdjustModal>
          </Suspense>
        )}
        {!treeRows.ok ? (
          <div role="alert">{t(treeRows.error.userMessageKey)}</div>
        ) : tableReady ? (
          <AllowedTypeOptionsContext.Provider value={pluginTable?.allowedTypeOptions}>
          <HiddenTypeOptionsContext.Provider value={pluginTable?.hiddenTypeOptions}>
          <CellClipboardContext.Provider value={openCellClipboard}>
          <DndContext
            modifiers={[restrictToVerticalAxis]}
            onDragStart={handleDragStart}
            onDragMove={handleDragMove}
            onDragEnd={handleDragEnd}
            onDragCancel={handleDragCancel}
            sensors={rowSensors}
          >
            <Dropdown
              trigger={["contextMenu"]}
              open={menuRowId !== null || cellTarget !== null}
              onOpenChange={(open) => {
                if (!open) { setMenuRowId(null); setCellTarget(null); }
              }}
              menu={cellTarget ? cellMenu : { items: rowMenuItems }}
            >
              <div className="register-table__context">
                <SortableContext
                  items={visibleRows.map((r) => r.rowId)}
                  strategy={verticalListSortingStrategy}
                >
                  {/* 斑马纹：按行号奇偶交替打类（antd Table 内置能力 rowClassName）。
                  该类经 rc-table 作为 className 传入自定义行组件 MemoRow（...rest 透传），
                  MemoRow 的 memo 比较器已按字符串值比较 className，不会破坏行级性能优化。
                  样式见 apps/web/src/index.css 的 register-table__row--striped 规则。 */}
                  <Table<RegisterRow>
                    ref={tableRef}
                    size="small"
                    rowKey="rowId"
                    columns={columns}
                    dataSource={visibleRows}
                    expandable={{
                      expandedRowKeys: searchResult
                        ? (searchExpandedKeys ?? searchResult.expandedKeys)
                        : expandedKeys,
                      onExpandedRowsChange: searchResult
                        ? setSearchExpandedKeys
                        : setExpandedKeys,
                    }}
                    pagination={false}
                    style={{
                      ...(tableBodyHeight > 0 || virtualScrollingEnabled ? { flex: 1, minHeight: 0 } : {}),
                    }}
                    rowClassName={(_record, index) =>
                      isVirtualBitRow(_record)
                        ? "register-table__row--bit"
                        : isVirtualChildRow(_record)
                          ? "register-table__row--child"
                          : index % 2 === 1
                            ? "register-table__row--striped"
                            : ""
                    }
                    // antd v6 Virtual BodyGrid 支持先扁平化 tree children，再渲染可见行。
                    virtual={virtualScrollingEnabled}
                    {...(tableBodyHeight > 0 ||
                    rows.length > virtualScrollThreshold
                      ? ({
                          listItemHeight: rowHeight,
                        } as RegisterTableVirtualProps)
                      : {})}
                    scroll={{
                      x: tableScrollWidth,
                      // 虚拟表 scroll.y 必须为数字：隐藏未测量表（tableBodyHeight=0）用兜底高度，
                      // 显示后由 ResizeObserver 校正。否则 rc-table 虚拟渲染失败（0 行 + 报错复现）。
                      ...(tableBodyHeight > 0 ||
                      rows.length > virtualScrollThreshold
                        ? {
                            y:
                              tableBodyHeight > 0
                                ? tableBodyHeight
                                : FALLBACK_VIRTUAL_HEIGHT,
                          }
                        : {}),
                    }}
                    rowSelection={{
                      columnWidth: GRIP_COLUMN_WIDTH,
                      columnTitle: (selection) => (
                        <Dropdown trigger={["contextMenu"]} menu={selectionMenu}>
                          <span className="register-table__grip-heading">
                            <HolderOutlined aria-hidden />
                            {selection}
                          </span>
                        </Dropdown>
                      ),
                      selectedRowKeys: selectedRowIds,
                      onChange: (keys) =>
                        setSelectedRowIds(
                          keys.map((k) => String(k)) as RowId[],
                        ),
                      // 虚拟子行/位明细行：不可多选（复选框禁用）。
                      onCell: (row) => ({
                        onContextMenu: isVirtualRow(row) ? undefined : (event) =>
                          rowHandlersRef.current.onRowContextMenu(row.rowId, event),
                      }),
                      getCheckboxProps,
                      renderCell: (_checked, row, _index, originNode) =>
                        isVirtualRow(row) ? null : <RowGrip>{originNode}</RowGrip>,
                    }}
                    components={{
                      // 窄屏不支持列拖拽或手动调宽，原生表头仍接收地址排序事件。
                      ...(!isMobileLayout && {
                        header: { wrapper: ColumnDragHeader, cell: HeaderCell },
                      }),
                      body: { row: MemoRow },
                    }}
                    onRow={(record, index = 0): MemoTableRowProps => ({
                      // 行级右键冒泡拦截：非 drag 列 stopPropagation 保留系统右键菜单（见 handleRowContextMenuBubble）。
                      onContextMenu: (event) =>
                        rowHandlersRef.current.onRowContextMenuBubble(event),
                      _record: record,
                      _index: index,
                      _selection: selectedRowIds,
                      _colOrder: columnOrderSignature,
                    })}
                    locale={{
                      selectionAll: t("table.selectAllRows"),
                      selectInvert: t("table.invertRows"),
                      selectNone: t("table.clearSelection"),
                      emptyText: query ? (
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description={t("table.noSearchResults")}
                        />
                      ) : (
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description={
                            <>
                              <div>{t("table.emptySheet")}</div>
                              <div
                                style={{
                                  color: "var(--ant-color-text-tertiary)",
                                  fontSize: 12,
                                }}
                              >
                                {t("table.emptySheetHint")}
                              </div>
                            </>
                          }
                        >
                          <Button
                            size="small"
                            type="primary"
                            icon={<PlusOutlined />}
                            onClick={handleAddRow}
                          >
                            {t("table.addRow")}
                          </Button>
                        </Empty>
                      ),
                    }}
                  />
                </SortableContext>
              </div>
            </Dropdown>
          </DndContext>
          </CellClipboardContext.Provider>
          </HiddenTypeOptionsContext.Provider>
          </AllowedTypeOptionsContext.Provider>
        ) : (
          <div
            className="register-table-startup"
            role="status"
            aria-label={t("app.loading")}
          >
            <Typography.Text type="secondary">
              {t("app.loading")}
            </Typography.Text>
          </div>
        )}
      </Flex>
    </MobileNativeSelectContext.Provider>
  );
});

/**
 * 启动外壳与重表体之间的最后一道调度边界：生产启动先提交轻量占位，再让包含大量
 * selector、DnD 和 antd Table 的内部组件在独立 transition 中挂载。
 * 测试与嵌入式场景不设置 `deferBody` 时保持同步渲染。
 */
export const RegisterTable = memo(function RegisterTable(
  props: RegisterTableProps,
) {
  const { t, i18n } = useTranslation();
  const translation = useMemo(() => ({ t, i18n }), [t, i18n]);
  const staged = useAfterFirstPaint(props.deferBody === true);
  if (props.deferBody === true && !staged) {
    return (
      <div
        className="register-table-startup"
        role="status"
        aria-label={t("app.loading")}
      >
        <Typography.Text type="secondary">{t("app.loading")}</Typography.Text>
      </div>
    );
  }
  return (
    <TableTranslationContext.Provider value={translation}>
      <DeferredCellRenderProvider deferStartup={props.deferBody === true}>
        <RegisterTableContent {...props} />
      </DeferredCellRenderProvider>
    </TableTranslationContext.Provider>
  );
});
