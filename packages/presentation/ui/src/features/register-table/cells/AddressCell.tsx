import { memo, useState } from "react";
import type { MamepError, RowId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import type { RowFailure } from "../rows/row-result";
import { useTableTranslation } from "../shared/table-context";
import { useDeferredCellPlaceholder } from "../shared/deferred-render";
import { DeferredCellPlaceholder } from "./DeferredCellPlaceholder";
import { EditableCellValue } from "../editing/EditableCellValue";

// ---- 列级 memo 单元格（性能优化，P2）----
// 每个单元格组件只接收该列渲染所需的最小数据字段，actions 从 store 取（引用稳定）。
// 轮询/行更新重建行对象时，未变化字段的列经 React.memo 跳过渲染，
// 避免整行控件（Button/Switch/Select/Input/Tooltip 等）随 Data 值更新全部重渲染。

export const NoCell = memo(function NoCell({ order }: { order: number }) {
  return <>{order}</>;
});

interface NameCellProps {
  rowId: RowId;
  name: string;
  ariaLabel: string;
}

export const NameCell = memo(function NameCell(props: NameCellProps) {
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--text">
      <span className="register-table__editable-cell-value-wrap__text">{props.name}</span>
    </DeferredCellPlaceholder>
  ) : (
    <NameControl {...props} />
  );
});

function NameControl({ rowId, name, ariaLabel }: NameCellProps): React.ReactNode {
  // 可撤销（TECH_DESIGN §24.4）：改名经 store.setRowName 入撤销栈。
  const setRowName = useAppStore((s) => s.setRowName);
  return (
    <EditableCellValue
      value={name}
      deviceRowId={rowId}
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

export const RegisterCell = memo(function RegisterCell(props: RegisterCellProps) {
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder
      className={`register-table__virtual-placeholder--text${
        props.error === undefined ? "" : " register-table__virtual-placeholder--error"
      }`}
    >
      <span className="register-table__editable-cell-value-wrap__text">{props.addressDraft}</span>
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
      deviceRowId={rowId}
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

export const AddressAliasCell = memo(function AddressAliasCell(
  props: AddressAliasCellProps,
): React.ReactNode {
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--text">
      <span className="register-table__editable-cell-value-wrap__text">{props.value}</span>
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
  const activeRejection = rejected !== null && rejected.base === value ? rejected : null;
  const errorTip =
    activeRejection === null
      ? undefined
      : i18n.exists(activeRejection.error.userMessageKey)
        ? t(activeRejection.error.userMessageKey)
        : activeRejection.error.userMessageKey;
  return (
    <EditableCellValue
      value={activeRejection?.text ?? value}
      deviceRowId={rowId}
      addressAliasId={aliasId}
      columnKey="addressAlias"
      ariaLabel={ariaLabel}
      disabled={disabled}
      error={activeRejection !== null}
      {...(errorTip !== undefined ? { errorTip } : {})}
      onCommit={(text) => {
        const result = commitRowAddressAlias(rowId, aliasId, text);
        if (result.ok) setRejected(null);
        else setRejected({ base: value, text, error: result.error });
      }}
    />
  );
}
