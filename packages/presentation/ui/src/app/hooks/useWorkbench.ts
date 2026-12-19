import type { MamepAppProps } from "../MamepApp";
import { useSheetNavigation, useSheetMenuItem } from "../SheetNavigation";
import { useTableGroups, useGroupMenu, useSidebarTools, useSidebar } from "../AppSidebar";
import { useHeader } from "../AppHeader";
import { useToolPages } from "./useToolPages";
import { useShellStartup } from "./useShellStartup";
import { useWorkspaceSelection } from "./useWorkspaceSelection";
import { useAppTheme } from "./useAppTheme";
import { useSheetGroups } from "./useSheetGroups";
import { useShellLayout } from "./useShellLayout";
import { useShellEffects } from "./useShellEffects";
import { useHostEffects } from "./useHostEffects";
import { useConnectionActions } from "./useConnectionActions";

export function useWorkbench(props: MamepAppProps) {
  const toolPagesModel = useToolPages(props);
  const shellStartupModel = useShellStartup(toolPagesModel);
  const workspaceSelectionModel = useWorkspaceSelection(toolPagesModel);
  const appThemeModel = useAppTheme(toolPagesModel);
  const sheetGroupsModel = useSheetGroups(toolPagesModel, workspaceSelectionModel);
  const shellLayoutModel = useShellLayout(shellStartupModel, workspaceSelectionModel);
  const shellEffectsModel = useShellEffects(
    shellLayoutModel,
    toolPagesModel,
    workspaceSelectionModel,
    sheetGroupsModel,
    appThemeModel,
  );
  useHostEffects(toolPagesModel, shellEffectsModel, workspaceSelectionModel, shellLayoutModel);
  const connectionActionsModel = useConnectionActions(
    workspaceSelectionModel,
    toolPagesModel,
    sheetGroupsModel,
  );
  const sheetNavigationModel = useSheetNavigation(
    shellLayoutModel,
    workspaceSelectionModel,
    sheetGroupsModel,
    toolPagesModel,
  );
  const sheetMenuItemModel = useSheetMenuItem(
    toolPagesModel,
    sheetGroupsModel,
    sheetNavigationModel,
    shellLayoutModel,
  );
  const tableGroupsModel = useTableGroups(
    sheetGroupsModel,
    toolPagesModel,
    shellLayoutModel,
    sheetMenuItemModel,
    shellStartupModel,
  );
  const groupMenuModel = useGroupMenu(
    sheetGroupsModel,
    toolPagesModel,
    shellLayoutModel,
    sheetNavigationModel,
    tableGroupsModel,
    sheetMenuItemModel,
  );
  const sidebarToolsModel = useSidebarTools(
    tableGroupsModel,
    sheetGroupsModel,
    toolPagesModel,
    groupMenuModel,
    shellLayoutModel,
  );
  const sidebarModel = useSidebar(
    connectionActionsModel,
    toolPagesModel,
    workspaceSelectionModel,
    shellLayoutModel,
    tableGroupsModel,
    groupMenuModel,
    sheetGroupsModel,
    sidebarToolsModel,
  );
  const headerModel = useHeader(
    toolPagesModel,
    sheetGroupsModel,
    shellLayoutModel,
    shellStartupModel,
    sidebarModel,
    connectionActionsModel,
    workspaceSelectionModel,
  );
  return {
    sheetGroupsModel,
    toolPagesModel,
    shellStartupModel,
    workspaceSelectionModel,
    shellLayoutModel,
    sheetNavigationModel,
    headerModel,
    sidebarToolsModel,
    sidebarModel,
    appThemeModel,
  };
}
