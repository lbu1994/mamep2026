import { memo, useId, useSyncExternalStore } from "react";
import type { SimulationControls } from "@mamep2026/simulation";
import type { RowId, SheetId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { writeRowById } from "../rows/row-io";
import { isCommunicationAvailable } from "../../../host/communication-gate";
import { useTableTranslation } from "../shared/table-context";
import { useDeferredCellPlaceholder } from "../shared/deferred-render";
import { DeferredCellPlaceholder } from "./DeferredCellPlaceholder";
import { rowControlAriaLabel } from "./cell-labels";
import { CellTooltip } from "./PollingCell";

interface WriteCellProps {
  sheetId: SheetId;
  simulation: SimulationControls | undefined;
  address: number | undefined;
  registerCount: number;
  rowId: RowId;
  rowNumber: number;
  addressDraft: string;
  hasAddress: boolean;
  /** 范围长度与类型合法集匹配：不匹配时禁用读写。 */
  typeCountValid: boolean;
  communicationReasonId: string;
}

export const WriteCell = memo(function WriteCell(props: WriteCellProps) {
  if (props.simulation) return <SimulationWriteCell {...props} controls={props.simulation} />;
  return <WriteButton {...props} writable />;
});

function SimulationWriteCell(props: WriteCellProps & { controls: SimulationControls }) {
  const { controls, sheetId, address, registerCount } = props;
  const slave = useAppStore((s) =>
    s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.slaveAddress,
  );
  const transform = useAppStore((s) =>
    s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.addressTransform ?? null,
  );
  const readOnly = useSyncExternalStore(controls.subscribeRules, () =>
    slave !== undefined && address !== undefined &&
    controls.isReadOnly(slave, address, registerCount, transform),
  );
  return <WriteButton {...props} writable={!readOnly} />;
}

interface ButtonProps extends WriteCellProps {
  writable: boolean;
}

function WriteButton(props: ButtonProps) {
  const { t } = useTableTranslation();
  const communicationAvailable = useAppStore((s) => isCommunicationAvailable(s.connectionState));
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--button">
      <button
        type="button"
        className="register-table__row-action register-table__row-action--write"
        disabled={
          !communicationAvailable || !props.hasAddress || !props.typeCountValid || !props.writable
        }
        tabIndex={-1}
      >
        {t("table.write")}
      </button>
    </DeferredCellPlaceholder>
  ) : (
    <WriteControl {...props} communicationAvailable={communicationAvailable} />
  );
}

interface WriteControlProps extends ButtonProps {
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
          ? t("simulation.readOnly")
          : null;
  const disabled = reason !== null;
  const describedBy =
    reason === null ? undefined : communicationAvailable ? localReasonId : communicationReasonId;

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
      aria-label={rowControlAriaLabel(t, t("table.write"), rowNumber, addressDraft)}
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
