import type { MenuProps } from "antd/es/menu";
import { useAppStore } from "../../../state/app-store";
import { traceUnavailableReason } from "../../trace/trace-availability";
import { buildRowMenuItems, type RowMenuActions } from "../components/RegisterRowMenu";
import { hasPlatformCapability } from "../../../host/host-contracts";
import type { useTableContributions } from "./useTableContributions";
import type { useTableSearch } from "./useTableSearch";
import type { useTableControls } from "./useTableControls";
import type { useTableSelection } from "./useTableSelection";

export function useTableMenus(
  tableControlsModel: ReturnType<typeof useTableControls>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
  tableSelectionModel: ReturnType<typeof useTableSelection>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
) {
  const { menuRowId, setMenuRowId, cellTarget, setCellTarget } = tableControlsModel;
  const { rows } = tableSearchModel;
  const {
    insertRowBefore,
    insertRowAfter,
    moveSelectedRows,
    copySelectedRows,
    cutSelectedRows,
    pasteRows,
    deleteSelectedRows,
    selectedRowIds,
  } = tableSelectionModel;
  const { sheetId, t, host, message } = tableContributionsModel;
  const traceWindowOpen = useAppStore(
    (s) => menuRowId !== null && s.traceWindows[menuRowId] !== undefined,
  );
  const menuRow = rows.find((row) => row.rowId === menuRowId);
  const traceDisabledReason =
    menuRow === undefined || traceWindowOpen ? null : traceUnavailableReason(menuRow);
  const rowMenuActions: RowMenuActions = {
    message,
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
          ...(cellTarget.canClear ? [{ key: "cut", label: t("table.cut") }] : []),
          ...(cellTarget.replace ? [{ key: "paste", label: t("table.paste") }] : []),
          ...(cellTarget.canClear ? [{ key: "clear", label: t("panel.clear") }] : []),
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
        if (!result.ok || result.value === null) message.error(t("errors.clipboardUnavailable"));
        else if (isCurrentTarget() && cellTarget.replace?.(result.value) === false)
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

  return { cellMenu, rowMenuItems };
}
