import type { RegisterTableProps } from "../shared/table-layout";
import { useTableContributions } from "./useTableContributions";
import { useTableSearch } from "./useTableSearch";
import { useTableControls } from "./useTableControls";
import { useTableFocus, useVirtualScroll } from "./useVirtualScroll";
import { useTableHeight } from "./useTableHeight";
import { useTableSelection } from "./useTableSelection";
import { useTableSettings } from "./useTableSettings";
import { useReadAll } from "./useReadAll";
import { useRowDrag } from "./useRowDrag";
import { useRowActions } from "./useRowActions";
import { useTableMenus } from "./useTableMenus";
import { useColumnLayout } from "../columns/useColumnLayout";
import { useIdentityColumns } from "../columns/useIdentityColumns";
import { useAddressColumns } from "../columns/useAddressColumns";
import { useDataColumns } from "../columns/useDataColumns";
import { useCommentColumns } from "../columns/useCommentColumns";
import { useColumnFit } from "../columns/useColumnFit";
import { useTableColumns } from "../columns/useTableColumns";
import { useTableDrag } from "./useTableDrag";
import { useTableRow } from "../rows/useTableRow";
import { useEditShortcuts, useTableKeyboard } from "./useTableKeyboard";
import { useEditMenu } from "./useEditMenu";
import { useActionMenu } from "./useActionMenu";

export function useRegisterTable(props: RegisterTableProps) {
  const tableContributionsModel = useTableContributions(props);
  const tableSearchModel = useTableSearch(tableContributionsModel);
  const tableControlsModel = useTableControls(tableContributionsModel);
  useTableFocus(tableControlsModel);
  useVirtualScroll(tableControlsModel);
  const tableHeightModel = useTableHeight(
    tableContributionsModel,
    tableControlsModel,
    tableSearchModel,
  );
  const tableSelectionModel = useTableSelection(tableContributionsModel, tableSearchModel);
  const tableSettingsModel = useTableSettings(tableContributionsModel);
  const readAllModel = useReadAll(tableContributionsModel, tableControlsModel, tableSearchModel);
  const rowDragModel = useRowDrag(tableSearchModel, tableContributionsModel, tableControlsModel);
  const rowActionsModel = useRowActions(
    tableSelectionModel,
    tableControlsModel,
    tableContributionsModel,
    tableSearchModel,
  );
  const tableMenusModel = useTableMenus(
    tableControlsModel,
    tableSearchModel,
    tableSelectionModel,
    tableContributionsModel,
  );
  const columnLayoutModel = useColumnLayout(
    tableControlsModel,
    tableContributionsModel,
    tableSearchModel,
  );
  const identityColumnsModel = useIdentityColumns(
    tableContributionsModel,
    tableSearchModel,
    tableSettingsModel,
  );
  const addressColumnsModel = useAddressColumns(
    tableSettingsModel,
    tableContributionsModel,
    tableSearchModel,
  );
  const dataColumnsModel = useDataColumns(
    tableContributionsModel,
    tableSettingsModel,
    tableSearchModel,
  );
  const commentColumnsModel = useCommentColumns(tableContributionsModel, tableSettingsModel);
  const columnFitModel = useColumnFit(
    identityColumnsModel,
    addressColumnsModel,
    dataColumnsModel,
    commentColumnsModel,
    tableContributionsModel,
    tableControlsModel,
    tableSearchModel,
    tableSettingsModel,
  );
  const tableColumnsModel = useTableColumns(
    columnFitModel,
    tableControlsModel,
    columnLayoutModel,
    tableSearchModel,
  );
  const tableDragModel = useTableDrag(columnFitModel, tableContributionsModel);
  const tableRowModel = useTableRow(tableColumnsModel, tableSearchModel);
  const editShortcutsModel = useEditShortcuts(
    rowActionsModel,
    tableSelectionModel,
    tableContributionsModel,
    tableSearchModel,
  );
  useTableKeyboard(
    tableControlsModel,
    tableContributionsModel,
    readAllModel,
    rowActionsModel,
    columnFitModel,
    editShortcutsModel,
  );
  const editMenuModel = useEditMenu(
    tableSettingsModel,
    tableContributionsModel,
    tableSelectionModel,
    columnFitModel,
    tableSearchModel,
    tableControlsModel,
  );
  const actionMenuModel = useActionMenu(
    tableContributionsModel,
    tableSearchModel,
    rowActionsModel,
    tableSelectionModel,
    editMenuModel,
    tableControlsModel,
    readAllModel,
  );
  return {
    tableContributionsModel,
    tableSettingsModel,
    tableControlsModel,
    tableSelectionModel,
    tableSearchModel,
    actionMenuModel,
    editMenuModel,
    tableColumnsModel,
    tableHeightModel,
    rowActionsModel,
    tableDragModel,
    tableRowModel,
    rowDragModel,
    tableMenusModel,
  };
}
