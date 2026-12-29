import { lazy, Suspense } from "react";
import { useDevices } from "../../devices/state";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import Input from "antd/es/input";
import { UnixTimestampInput } from "../components/UnixTimestampInput";
import type { InputRef } from "antd/es/input";
import Tooltip from "antd/es/tooltip";
import type { RowId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { CellClipboardContext } from "./cell-clipboard";
import type { EditableCellColumnKey } from "../cells/cell-labels";

// ---- 可编辑单元格（antd 可编辑单元格模式）----
// 非编辑态：值以无边框文本显示（hover 出现边框提示可编辑），点击或 Enter/Space 进入编辑；
// 编辑态：`Input variant="filled"` 自动聚焦，Enter 或失焦提交。
// 草稿保存在组件本地（短暂态），提交后才写 store——不依赖行内长存状态，
// 虚拟滚动下离屏行卸载不丢已提交值；列级 memo 只传本列最小 props，
// 组件内部 editing/草稿状态不影响行级 MemoRow 的引用比较（P2 优化保持不变）。

const Candidates = lazy(() => import("../../devices/Candidates"));
interface EditableCellValueProps {
  deviceRowId?: RowId;
  /** 地址别名列的表类型别名 ID：供设备候选按当前表别名格式化/解析。 */
  addressAliasId?: string | undefined;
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
  /** 非编辑态值右侧的附加节点（如 Data 列结果图标）；编辑态不显示。 */
  trailing?: React.ReactNode;
  /** 只读（位明细行）：禁用进入编辑，仅展示文本。 */
  disabled?: boolean;
  /** 提交回调（Enter/失焦）：参数为最终草稿；草稿未变时不调用。 */
  onCommit: (value: string) => void;
}

function useCellEditor({
  value,
  readRowId,
  timestampRegisterCount,
  columnKey,
  disabled = false,
  onCommit,
}: EditableCellValueProps) {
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
    (previousRead.value !== value || previousRead.readCompletion !== readCompletion)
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
      (readCompletion !== undefined && committedRead.current.readCompletion !== readCompletion)
    ) {
      externalRevision.current += 1;
      draftRef.current = value;
    }
    committedRead.current = { value, readCompletion };
  }, [columnKey, value, readCompletion]);
  useEffect(
    () => () => {
      externalRevision.current += 1;
    },
    [],
  );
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
    // 日历失焦后，触发点击的布局操作可能卸载单元格并作废延迟任务。
    if (timestampRegisterCount !== undefined && !restoreFocus) {
      setEditing(false);
      if (nextValue !== value) onCommit(nextValue);
      return;
    }
    const readAtCommit =
      readRowId === undefined ? undefined : useAppStore.getState().rowReadCompletions[readRowId];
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
        readRowId === undefined ? undefined : useAppStore.getState().rowReadCompletions[readRowId];
      if (revision === externalRevision.current && latestRead === readAtCommit) {
        onCommit(nextValue);
        setOptimisticValue(null);
      }
    }, 0);
  };

  const displayedValue =
    optimisticValue !== null && value === optimisticValue.baseValue ? optimisticValue.value : value;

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
  return {
    editing,
    draft,
    setDraft,
    inputRef,
    wrapperRef,
    draftRef,
    startEdit,
    commit,
    displayedValue,
    onContextMenu,
  };
}

export function EditableCellValue(
  props: EditableCellValueProps,
): React.ReactNode {
  const [anchor, attach] = useState<HTMLInputElement | null>(null);
  const {
    value,
    addressAliasId,
    timestampRegisterCount,
    columnKey,
    ariaLabel,
    error = false,
    errorTip,
    trailing,
    disabled = false,
  } = props;
  const {
    editing,
    draft,
    setDraft,
    inputRef,
    wrapperRef,
    draftRef,
    startEdit,
    commit,
    displayedValue,
    onContextMenu,
  } = useCellEditor(props);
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
    const deviceId = props.deviceRowId ?? props.readRowId;
    return (
      <>
        <Input
          ref={inputRef}
          onFocus={(e) => {
            if (deviceId && useDevices.getState().indexes.size)
              attach(e.currentTarget);
          }}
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
          onBlur={() => {
            if (anchor) attach(null);
            commit(false);
          }}
        />
        {deviceId && anchor && useDevices.getState().indexes.size > 0 && (
          <Suspense>
            <Candidates
              id={deviceId}
              field={columnKey}
              addressAliasId={addressAliasId}
              text={draft}
              input={anchor}
              finish={(value) => {
                draftRef.current = value ?? props.value;
                commit(true);
              }}
            />
          </Suspense>
        )}
      </>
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
      <span className="register-table__editable-cell-value-wrap__text">{displayedValue}</span>
      {trailing}
    </div>
  );
  return error && errorTip !== undefined ? (
    <Tooltip title={errorTip}>{wrap}</Tooltip>
  ) : (
    wrap
  );
}
