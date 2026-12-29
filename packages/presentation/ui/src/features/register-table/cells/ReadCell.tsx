import { memo, useId } from "react";
import type { RowId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { readRowById } from "../rows/row-io";
import { isCommunicationAvailable } from "../../../host/communication-gate";
import { useTableTranslation } from "../shared/table-context";
import { useDeferredCellPlaceholder } from "../shared/deferred-render";
import { DeferredCellPlaceholder } from "./DeferredCellPlaceholder";
import { rowControlAriaLabel } from "./cell-labels";
import { CellTooltip } from "./PollingCell";

interface ReadCellProps {
  rowId: RowId;
  rowNumber: number;
  addressDraft: string;
  hasAddress: boolean;
  /** 范围长度与类型合法集匹配：不匹配时禁用读写。 */
  typeCountValid: boolean;
  communicationReasonId: string;
}

export const ReadCell = memo(function ReadCell(props: ReadCellProps) {
  const { t } = useTableTranslation();
  const communicationAvailable = useAppStore((s) => isCommunicationAvailable(s.connectionState));
  const failed = useAppStore((s) => s.rowResults[props.rowId]?.manualRead);
  const disabled = !communicationAvailable || !props.hasAddress || !props.typeCountValid;
  const retryLabel = failed && !disabled ? t("table.retryRead") : undefined;
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--button">
      <button
        type="button"
        className="register-table__row-action register-table__row-action--read"
        data-retry={retryLabel ? true : undefined}
        disabled={disabled}
        tabIndex={-1}
      >
        {retryLabel ?? t("table.read")}
      </button>
    </DeferredCellPlaceholder>
  ) : (
    <ReadControl
      {...props}
      communicationAvailable={communicationAvailable}
      retryLabel={retryLabel}
    />
  );
});

interface ReadControlProps extends ReadCellProps {
  communicationAvailable: boolean;
  retryLabel: string | undefined;
}

function ReadControl({
  rowId,
  rowNumber,
  addressDraft,
  hasAddress,
  typeCountValid,
  communicationReasonId,
  communicationAvailable,
  retryLabel,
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
    reason === null ? undefined : communicationAvailable ? localReasonId : communicationReasonId;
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
  const action = t("table.read");
  const target = rowControlAriaLabel(t, action, rowNumber, addressDraft);
  const button = (
    <button
      type="button"
      className="register-table__row-action register-table__row-action--read"
      data-retry={retryLabel ? true : undefined}
      disabled={disabled}
      aria-label={retryLabel ? `${target} · ${retryLabel}` : target}
      aria-describedby={describedBy}
      onClick={handleRead}
    >
      {retryLabel ?? action}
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
