import { memo } from "react";
import Button from "antd/es/button";
import Flex from "antd/es/flex";
import Tooltip from "antd/es/tooltip";
import type { DataType, RowId, SheetType } from "@mamep2026/domain";
import { coreTableTypeMeta } from "@mamep2026/domain";
import { isUnixTimestampType } from "@mamep2026/data-conversion";
import { rowDataTypeError } from "@mamep2026/register-table";
import { useAppStore } from "../../../state/app-store";
import type { RowFailure, RowSuccess } from "../rows/row-result";
import { useTableTranslation } from "../shared/table-context";
import { useDeferredCellPlaceholder } from "../shared/deferred-render";
import { DeferredCellPlaceholder } from "./DeferredCellPlaceholder";
import { EditableCellValue } from "../editing/EditableCellValue";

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

// 静态路径由滚动占位和正式控件共用，无需为每个可见行加载图标组件。
const statusPaths = {
  success: "M2.5 8.5 6 12 13.5 4",
  error: "M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 1 1 0-13 M8 4.5v4 M8 11v.1",
  dirty: "M2 14l3.5-.8L14 4.7 11.3 2 2.8 10.5Z M9.5 3.8l2.7 2.7",
};

export const DataCell = memo(function DataCell(props: DataCellProps) {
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
  const error =
    typeError === null
      ? (valueError ?? props.error)
      : { messageKey: typeError.userMessageKey, detail: typeError.code };
  const failure = useAppStore((s) => s.rowResults[props.rowId]);
  const dirty = useAppStore((s) => s.rowDirty[props.rowId] ?? false);
  const success = useAppStore((s) => s.rowSuccess[props.rowId]);
  const placeholder = useDeferredCellPlaceholder();
  const status = failure !== undefined ? "error" : dirty ? "dirty" : success ? "success" : null;
  const content =
    placeholder && !needsRepair ? (
      <DeferredCellPlaceholder
        className={`register-table__virtual-placeholder--text${
          error === undefined ? "" : " register-table__virtual-placeholder--error"
        }`}
      >
        <span className="register-table__editable-cell-value-wrap__text">{props.cellText}</span>
        {status === null ? null : (
          <svg
            className={`register-table__status-dot register-table__status-dot--${status}`}
            viewBox="0 0 16 16"
            aria-hidden="true"
          >
            <path d={statusPaths[status]} />
          </svg>
        )}
      </DeferredCellPlaceholder>
    ) : (
      <DataControl {...props} error={error} failure={failure} dirty={dirty} success={success} />
    );
  return needsRepair ? (
    <Flex align="center">
      <div style={{ flex: 1, minWidth: 0 }}>{content}</div>
      <Button size="small" type="link" onClick={() => setRowDataType(props.rowId, "bool")}>
        {t("table.repairBool")}
      </Button>
    </Flex>
  ) : (
    content
  );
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
      <RowStatusIcon status="error" failure={failure} />
    ) : dirty ? (
      <RowStatusIcon status="dirty" />
    ) : success !== undefined ? (
      <RowStatusIcon status="success" kind={success.kind} />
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

/** 编辑态由 EditableCellValue 隐藏图标。 */
function RowStatusIcon({
  status,
  kind,
  failure,
}: {
  status: keyof typeof statusPaths;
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
    tip = kind === "write" ? t("rowStatus.writeSuccess") : t("rowStatus.readSuccess");
  }
  return (
    <Tooltip title={tip}>
      <svg
        className={`register-table__status-dot register-table__status-dot--${status}`}
        viewBox="0 0 16 16"
        role="img"
        aria-label={tip}
      >
        <path d={statusPaths[status]} />
      </svg>
    </Tooltip>
  );
}
