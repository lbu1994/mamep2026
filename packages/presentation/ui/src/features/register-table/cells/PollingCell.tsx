import { memo, useId, useState } from "react";
import Tooltip, { type TooltipProps } from "antd/es/tooltip";
import { CheckOutlined, CloseOutlined, LoadingOutlined } from "@ant-design/icons";
import type { RowId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { isCommunicationAvailable } from "../../../host/communication-gate";
import { useTableTranslation } from "../shared/table-context";
import { rowControlAriaLabel } from "./cell-labels";

interface WpCellProps {
  rowId: RowId;
  rowNumber: number;
  addressDraft: string;
  pollingEnabled: boolean;
  hasAddress: boolean;
  communicationReasonId: string;
}

type WpVisualState = "off" | "paused" | "waiting" | "success" | "failure";

export const WpCell = memo(function WpCell(props: WpCellProps) {
  const communicationAvailable = useAppStore((s) => isCommunicationAvailable(s.connectionState));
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
export function CellTooltip({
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
    reason === null ? statusId : communicationAvailable ? localReasonId : communicationReasonId;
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
  const lastUpdateLabel =
    lastReadSecond === undefined
      ? t("table.lastUpdateUnknown")
      : t("table.lastUpdateAt", {
          time: new Date(lastReadSecond * 1000).toLocaleTimeString(i18n.language, {
            hour12: false,
          }),
        });
  const statusDescription =
    pollingState === "off" ? statusLabel : `${statusLabel} · ${lastUpdateLabel}`;
  const tooltipTitle = reason ?? (pollingState === "off" ? t("table.wpHint") : statusDescription);
  return (
    <>
      <PollingTooltip title={tooltipTitle}>
        <span className="register-table__wp" data-polling-state={pollingState}>
          <button
            type="button"
            role="switch"
            className="register-table__wp-switch"
            aria-label={rowControlAriaLabel(t, t("table.pollAction"), rowNumber, addressDraft)}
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

function WpStatusIndicator({ state }: { state: WpVisualState }): React.ReactNode {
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
