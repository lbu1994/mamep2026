import type { MenuProps } from "antd/es/menu";
import Button from "antd/es/button";
import Dropdown from "antd/es/dropdown";
import { SidebarGlyph } from "../assets/SidebarGlyph";
import { MoreOutlined } from "@ant-design/icons";
import type { SheetId } from "@mamep2026/domain";
import { SheetNameEditor } from "../features/sheet/SheetNameEditor";
import { TruncatedText } from "../shared/components/TruncatedText";
import { buildSheetMenuItems } from "../features/sheet/SheetMenu";
import { SIDEBAR_MENU_ALIGN, type RenameSource } from "./hooks/shell-layout";
import type { useToolPages } from "./hooks/useToolPages";
import type { useWorkspaceSelection } from "./hooks/useWorkspaceSelection";
import type { useSheetGroups } from "./hooks/useSheetGroups";
import type { useShellLayout } from "./hooks/useShellLayout";

export function useSheetNavigation(
  shellLayoutModel: ReturnType<typeof useShellLayout>,
  workspaceSelectionModel: ReturnType<typeof useWorkspaceSelection>,
  sheetGroupsModel: ReturnType<typeof useSheetGroups>,
  toolPagesModel: ReturnType<typeof useToolPages>,
) {
  const {
    setSidebarRenamingSheetId,
    setTabRenamingSheetId,
    setPendingDeleteSheetId,
    pendingDeleteSheetId,
    deleteSheet,
    setPendingBulkClose,
    pendingBulkClose,
    closeOtherSheets,
    closeSheetsToLeft,
    closeSheetsToRight,
    moveSheetTo,
    duplicateSheet,
  } = shellLayoutModel;
  const { setActiveSheetId, allSheetMeta } = workspaceSelectionModel;
  const { sheetMeta } = sheetGroupsModel;
  const { t, toolWindows } = toolPagesModel;
  const startTabRename = (sheetId: SheetId): void => {
    // 互斥：从页签头开始编辑时取消侧边栏既有编辑态。
    setSidebarRenamingSheetId(null);
    setTabRenamingSheetId(sheetId);
  };
  const startSidebarRename = (sheetId: SheetId): void => {
    // 互斥：从侧边栏开始编辑时取消页签头既有编辑态。
    setTabRenamingSheetId(null);
    setSidebarRenamingSheetId(sheetId);
  };

  const handleRenameSheet = (sheetId: SheetId, source: RenameSource): void => {
    setActiveSheetId(sheetId);
    if (source === "tab") {
      startTabRename(sheetId);
    } else {
      startSidebarRename(sheetId);
    }
  };

  const handleDeleteSheet = (sheetId: SheetId): void => {
    setPendingDeleteSheetId(sheetId);
  };

  const confirmDeleteSheet = (): void => {
    if (pendingDeleteSheetId !== null) {
      deleteSheet(pendingDeleteSheetId);
    }
    setPendingDeleteSheetId(null);
  };

  const handleCloseOthers = (sheetId: SheetId): void => {
    setPendingBulkClose({ kind: "others", sheetId });
  };

  const handleCloseToRight = (sheetId: SheetId): void => {
    setPendingBulkClose({ kind: "right", sheetId });
  };

  const confirmBulkClose = (): void => {
    if (pendingBulkClose !== null) {
      if (pendingBulkClose.kind === "others") {
        closeOtherSheets(pendingBulkClose.sheetId);
      } else if (pendingBulkClose.kind === "left") {
        closeSheetsToLeft(
          pendingBulkClose.sheetId,
          sheetMeta.map((sheet) => sheet.sheetId),
        );
      } else {
        closeSheetsToRight(pendingBulkClose.sheetId);
      }
    }
    setPendingBulkClose(null);
  };

  const firstOpenIndex = sheetMeta.findIndex((sheet) => sheet.open);
  const bulkTargetIndex = sheetMeta.findIndex(
    (sheet) => sheet.sheetId === pendingBulkClose?.sheetId,
  );
  const bulkCloseCount =
    pendingBulkClose === null || bulkTargetIndex < 0
      ? 0
      : pendingBulkClose.kind === "left"
        ? sheetMeta.slice(0, bulkTargetIndex).filter((sheet) => sheet.open).length
        : pendingBulkClose.kind === "right"
          ? sheetMeta.length - 1 - bulkTargetIndex
          : sheetMeta.length - 1;
  const closeLabel =
    pendingBulkClose?.kind === "left"
      ? "closeToLeft"
      : pendingBulkClose?.kind === "right"
        ? "closeToRight"
        : "closeOthers";

  const moveVisibleSheet = (id: SheetId, visibleIndex: number) => {
    const target = sheetMeta[visibleIndex];
    if (target)
      moveSheetTo(
        id,
        allSheetMeta.findIndex((sheet) => sheet.sheetId === target.sheetId),
      );
  };
  const sheetMenu = (
    sheetId: SheetId,
    index: number,
    source: RenameSource,
  ): NonNullable<MenuProps["items"]> =>
    buildSheetMenuItems(
      t,
      sheetId,
      index,
      sheetMeta.length,
      {
        onRename: (id) => handleRenameSheet(id, source),
        onDuplicate: (id) => {
          toolWindows.activate(null);
          duplicateSheet(id);
        },
        onCloseOthers: handleCloseOthers,
        onCloseToLeft: (id) => setPendingBulkClose({ kind: "left", sheetId: id }),
        onCloseToRight: handleCloseToRight,
        onMoveUp: (id) => moveVisibleSheet(id, index - 1),
        onMoveDown: (id) => moveVisibleSheet(id, index + 1),
        onDelete: handleDeleteSheet,
      },
      firstOpenIndex >= 0 && firstOpenIndex < index,
    );

  // ---- 侧边栏分组----
  // 两种导航视图共用表项、右键菜单和重命名输入框。

  return {
    sheetMenu,
    startTabRename,
    confirmDeleteSheet,
    closeLabel,
    confirmBulkClose,
    bulkCloseCount,
    moveVisibleSheet,
  };
}

export function useSheetMenuItem(
  toolPagesModel: ReturnType<typeof useToolPages>,
  sheetGroupsModel: ReturnType<typeof useSheetGroups>,
  sheetNavigationModel: ReturnType<typeof useSheetNavigation>,
  shellLayoutModel: ReturnType<typeof useShellLayout>,
) {
  const { activeTool, t } = toolPagesModel;
  const { currentSheet, renameSheet } = sheetGroupsModel;
  const { sheetMenu } = sheetNavigationModel;
  const { sidebarRenamingSheetId, setSidebarRenamingSheetId } = shellLayoutModel;
  const sheetMenuItem = (
    sheet: { sheetId: SheetId; name: string; open: boolean },
    index: number,
    groupKey: string,
  ): NonNullable<MenuProps["items"]>[number] => ({
    key: sheet.sheetId,
    "data-sheet-id": sheet.sheetId,
    "data-sheet-index": index,
    "data-sheet-group": groupKey,
    title: sheet.name,
    className:
      activeTool === null && sheet.sheetId === currentSheet?.sheetId
        ? "sheet-item sheet-item--active"
        : sheet.open
          ? "sheet-item"
          : "sheet-item sheet-item--closed",
    label: (
      <Dropdown
        trigger={["contextMenu"]}
        align={SIDEBAR_MENU_ALIGN}
        destroyOnHidden
        transitionName=""
        menu={{
          items: sheetMenu(sheet.sheetId, index, "sidebar"),
        }}
      >
        <span className="sheet-item__label-wrap">
          <SidebarGlyph name="sheet" className="sheet-item__glyph" />
          {sidebarRenamingSheetId === sheet.sheetId ? (
            <SheetNameEditor
              className="sheet-item__input"
              name={sheet.name}
              autoFocus
              onCommit={(name) => {
                renameSheet(sheet.sheetId, name);
                setSidebarRenamingSheetId(null);
              }}
              onCancel={() => setSidebarRenamingSheetId(null)}
            />
          ) : (
            <TruncatedText className="sheet-item__name" text={sheet.name} placement="right" focusable />
          )}
          <Dropdown
            align={SIDEBAR_MENU_ALIGN}
            destroyOnHidden
            transitionName=""
            menu={{
              items: sheetMenu(sheet.sheetId, index, "sidebar"),
            }}
            trigger={["click"]}
          >
            <Button
              type="text"
              size="small"
              className="sheet-item__more"
              aria-label={t("table.moreActions")}
              icon={<MoreOutlined />}
              onClick={(event) => event.stopPropagation()}
            />
          </Dropdown>
        </span>
      </Dropdown>
    ),
  });

  return { sheetMenuItem };
}
