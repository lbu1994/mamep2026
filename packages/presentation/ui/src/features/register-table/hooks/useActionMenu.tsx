import type { MenuProps } from "antd/es/menu";
import {
  ApiOutlined,
  ImportOutlined,
  ExportOutlined,
  ReloadOutlined,
  StopOutlined,
} from "@ant-design/icons";
import { tableShortcut } from "../../../shared/keyboard/shortcuts";
import { CommandLabel } from "../components/toolbar/CommandLabel";
import type { useTableContributions } from "./useTableContributions";
import type { useTableSearch } from "./useTableSearch";
import type { useTableControls } from "./useTableControls";
import type { useTableSelection } from "./useTableSelection";
import type { useReadAll } from "./useReadAll";
import type { useRowActions } from "./useRowActions";
import type { useEditMenu } from "./useEditMenu";

export function useActionMenu(
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
  rowActionsModel: ReturnType<typeof useRowActions>,
  tableSelectionModel: ReturnType<typeof useTableSelection>,
  editMenuModel: ReturnType<typeof useEditMenu>,
  tableControlsModel: ReturnType<typeof useTableControls>,
  readAllModel: ReturnType<typeof useReadAll>,
) {
  const { t, communicationAvailable, setConnectionModalOpen, toolbarActions, host, sheetType } =
    tableContributionsModel;
  const { visibleRows, handlePluginToolbarAction } = tableSearchModel;
  const { selectedIds } = rowActionsModel;
  const { setSelectedRowIds } = tableSelectionModel;
  const { editItems, settingsItems } = editMenuModel;
  const { readAllRunning } = tableControlsModel;
  const { handleCancelReadAll, handleReadAll } = readAllModel;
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
          case "all":
            return true;
          case "invert":
            return !selectedIds.has(row.rowId);
          case "odd":
            return index % 2 === 0;
          case "even":
            return index % 2 === 1;
          default:
            return false;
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
      host?.pluginRegistry.canExecuteCommand(action.pluginId, action.payload.id, sheetType) ??
      false;
    const disabledReason = !communicationAvailable
      ? t("table.connectBeforeCommunication")
      : !canHandle
        ? t("plugins.commandUnavailable")
        : null;
    const item = {
      key: JSON.stringify([action.pluginId, action.payload.id]),
      label: t(action.payload.titleKey),
      "data-testid": `plugin-toolbar-action-${action.payload.id}`,
      disabled: disabledReason !== null,
      ...(disabledReason ? { title: disabledReason, "aria-description": disabledReason } : {}),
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

  return { directActions, tableMenuItems, commMenuItems, selectionMenu };
}
