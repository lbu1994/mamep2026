import { openPluginPage } from "../features/plugin/tool-windows";
import { TraceSidebar } from "../features/trace/studio/TraceSidebar";
import type { MenuProps } from "antd/es/menu";
import Button from "antd/es/button";
import Dropdown from "antd/es/dropdown";
import Menu from "antd/es/menu";
import Tooltip from "antd/es/tooltip";
import { SidebarGlyph } from "../assets/SidebarGlyph";
import { MoreOutlined, PlusOutlined } from "@ant-design/icons";
import type { SheetId } from "@mamep2026/domain";
import { DEFAULT_SIDEBAR_WIDTH } from "@mamep2026/domain";
import { SidebarGroupTitle } from "./SidebarGroupTitle";
import type { useSheetNavigation, useSheetMenuItem } from "./SheetNavigation";
import { SIDEBAR_MENU_ALIGN } from "./hooks/shell-layout";
import type { useToolPages } from "./hooks/useToolPages";
import type { useShellStartup } from "./hooks/useShellStartup";
import type { useWorkspaceSelection } from "./hooks/useWorkspaceSelection";
import type { useSheetGroups } from "./hooks/useSheetGroups";
import type { useShellLayout } from "./hooks/useShellLayout";
import type { useConnectionActions } from "./hooks/useConnectionActions";

export function useTableGroups(
  sheetGroupsModel: ReturnType<typeof useSheetGroups>,
  toolPagesModel: ReturnType<typeof useToolPages>,
  shellLayoutModel: ReturnType<typeof useShellLayout>,
  sheetMenuItemModel: ReturnType<typeof useSheetMenuItem>,
  shellStartupModel: ReturnType<typeof useShellStartup>,
) {
  const { addSheet, sheetMeta, groupTables, setGroupTables, coreGroups } = sheetGroupsModel;
  const { toolWindows, t } = toolPagesModel;
  const {
    isMobileLayout,
    setMobileSidebarOpen,
    mobileSidebarMounted,
    sidebarCollapsed,
    sidebarWidth,
    setPanelLayout,
  } = shellLayoutModel;
  const { sheetMenuItem } = sheetMenuItemModel;
  const { shellBodyReady } = shellStartupModel;
  const createSidebarTable = (group: (typeof sheetGroupsModel.sheetGroups)[number]) => {
    toolWindows.activate(null);
    const title = t(group.titleKey, { lng: "en-US", defaultValue: group.sheetType });
    addSheet(group.sheetType, title, group.addressLayout);
    if (isMobileLayout) setMobileSidebarOpen(false);
  };
  // 分组视图沿用按表类型新建及同组拖拽；平铺视图直接列出可用表。
  const makeGroupedMenuItems = (
    groups: typeof sheetGroupsModel.sheetGroups,
  ): NonNullable<MenuProps["items"]> =>
    groups.map((group) => {
      const groupSheets = sheetMeta
        .map((sheet, index) => ({ ...sheet, index }))
        .filter((sheet) => sheet.type === group.sheetType);
      const groupTitle = t(group.titleKey);
      return {
        key: group.key,
        label: (
          <span className="sheet-sidebar__group-head" data-sheet-group={group.key}>
            {/* 标题可聚焦：截断时仍可通过悬停、键盘焦点和辅助技术取得完整名称。 */}
            <SidebarGroupTitle
              title={groupTitle}
              label={t(group.titleKey, { context: "sidebar" })}
            />
            <Tooltip title={t("sidebar.newTable")}>
              <Button
                type="text"
                size="small"
                className="sheet-sidebar__group-action"
                // 核心组保持「New Table」（既有 e2e 定位依赖）；
                // 插件组用组标题作 aria-label（语义 = 在该组新建对应类型表）。
                aria-label={
                  group.sheetType === "holding-register" ? t("sidebar.newTable") : t(group.titleKey)
                }
                icon={<PlusOutlined />}
                onClick={(event) => {
                  event.stopPropagation();
                  createSidebarTable(group);
                }}
              />
            </Tooltip>
          </span>
        ),
        children: groupSheets.map((sheet) => sheetMenuItem(sheet, sheet.index, group.key)),
      };
    });

  const createMenu = (
    groups: typeof sheetGroupsModel.sheetGroups,
  ): NonNullable<MenuProps["items"]>[number] => ({
    key: "create",
    type: "group",
    label: t("sidebar.newTable"),
    children: groups.map((group) => ({
      key: group.key,
      label: t(group.titleKey, { context: "sidebar" }),
      onClick: () => createSidebarTable(group),
    })),
  });

  const groupingItem = (grouped: boolean, setGrouped: (value: boolean) => void) => ({
    key: "grouping",
    label: t(grouped ? "sidebar.flatList" : "sidebar.groupByType"),
    onClick: () => setGrouped(!grouped),
  });

  const sidebarMounted =
    mobileSidebarMounted || (shellBodyReady && !isMobileLayout && !sidebarCollapsed);
  const tablesSection = sidebarMounted && (
    <div className="sheet-sidebar__section">
      <span className="sheet-sidebar__section-title">{t("sidebar.registerTables")}</span>
      <Dropdown
        trigger={["click"]}
        align={SIDEBAR_MENU_ALIGN}
        destroyOnHidden
        transitionName=""
        menu={{
          items: [
            groupingItem(groupTables, setGroupTables),
            isMobileLayout
              ? null
              : {
                  key: "resetSidebarWidth",
                  label: t("sidebar.resetWidth"),
                  disabled: sidebarWidth === DEFAULT_SIDEBAR_WIDTH,
                  onClick: () => setPanelLayout({ sidebarWidth: DEFAULT_SIDEBAR_WIDTH }),
                },
            { type: "divider" },
            createMenu(coreGroups),
          ],
        }}
      >
        <Button
          type="text"
          size="small"
          className="sheet-sidebar__options"
          aria-label={t("sidebar.tableOptions")}
          icon={<MoreOutlined />}
        />
      </Dropdown>
    </div>
  );

  return { makeGroupedMenuItems, sidebarMounted, groupingItem, createMenu, tablesSection };
}

export function useGroupMenu(
  sheetGroupsModel: ReturnType<typeof useSheetGroups>,
  toolPagesModel: ReturnType<typeof useToolPages>,
  shellLayoutModel: ReturnType<typeof useShellLayout>,
  sheetNavigationModel: ReturnType<typeof useSheetNavigation>,
  tableGroupsModel: ReturnType<typeof useTableGroups>,
  sheetMenuItemModel: ReturnType<typeof useSheetMenuItem>,
) {
  const { currentSheet, collapsedGroups, handleGroupOpenChange, sheetMeta } = sheetGroupsModel;
  const { activeTool, toolWindows } = toolPagesModel;
  const { openSheet, isMobileLayout, setMobileSidebarOpen, dragIndex, dragGroup } =
    shellLayoutModel;
  const { moveVisibleSheet } = sheetNavigationModel;
  const { makeGroupedMenuItems } = tableGroupsModel;
  const { sheetMenuItem } = sheetMenuItemModel;
  const renderSheetMenu = (groups: typeof sheetGroupsModel.sheetGroups, grouped: boolean) => {
    const groupTypes = new Set(groups.map((group) => group.sheetType));
    return (
      <Menu
        className="sheet-sidebar__list sheet-sidebar__menu sheet-sidebar__sidebar-menu"
        mode="inline"
        expandIcon={() => <SidebarGlyph name="right" className="sheet-sidebar__disclosure" />}
        selectable
        selectedKeys={
          activeTool === null && currentSheet !== undefined ? [currentSheet.sheetId] : []
        }
        openKeys={groups
          .filter((group) => !collapsedGroups.has(group.key))
          .map((group) => group.key)}
        onOpenChange={(keys) => {
          if (grouped) handleGroupOpenChange(groups, keys);
        }}
        onClick={({ key, domEvent }) => {
          // Dropdown 弹层（右键/更多菜单项）在 React 树上是 Menu item 的后代，
          // 点击弹层项会经 React 树冒泡到条目 onClick；但那是菜单动作（如 Duplicate）
          // 而非“切换表”意图，忽略以免把 active 切回源表。
          const target = domEvent.target as HTMLElement;
          if (target.closest(".ant-dropdown") !== null) return;
          // 已关闭的表：先重新打开再激活；已打开的表：仅切换。
          toolWindows.activate(null);
          openSheet(key as SheetId);
          if (isMobileLayout) setMobileSidebarOpen(false);
        }}
        onDragStart={(event) => {
          const li = (event.target as HTMLElement).closest<HTMLLIElement>("li[data-sheet-index]");
          if (li?.dataset.sheetIndex !== undefined) {
            dragIndex.current = Number(li.dataset.sheetIndex);
            dragGroup.current = li.dataset.sheetGroup ?? null;
          }
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const li = (event.target as HTMLElement).closest<HTMLLIElement>("li[data-sheet-index]");
          const fromIndex = dragIndex.current;
          const fromGroup = dragGroup.current;
          dragIndex.current = null;
          dragGroup.current = null;
          if (li?.dataset.sheetIndex === undefined) return;
          if (fromIndex === null) return;
          // 跨组禁拖：源/目标分组不同则忽略。
          if (li.dataset.sheetGroup !== fromGroup) return;
          const toIndex = Number(li.dataset.sheetIndex);
          if (fromIndex === toIndex) return;
          const source = sheetMeta[fromIndex];
          if (source !== undefined) {
            moveVisibleSheet(source.sheetId, toIndex);
          }
        }}
        items={
          grouped
            ? makeGroupedMenuItems(groups)
            : sheetMeta.flatMap((sheet, index) =>
                groupTypes.has(sheet.type) ? [sheetMenuItem(sheet, index, sheet.type)] : [],
              )
        }
      />
    );
  };

  return { renderSheetMenu };
}

export function useSidebarTools(
  tableGroupsModel: ReturnType<typeof useTableGroups>,
  sheetGroupsModel: ReturnType<typeof useSheetGroups>,
  toolPagesModel: ReturnType<typeof useToolPages>,
  groupMenuModel: ReturnType<typeof useGroupMenu>,
  shellLayoutModel: ReturnType<typeof useShellLayout>,
) {
  const { sidebarMounted, groupingItem, createMenu } = tableGroupsModel;
  const { pluginGroups, groupPluginTables, setPluginGroupingOverride } = sheetGroupsModel;
  const { sidebarPages, t, activeTool, pageIcon, toolTitle } = toolPagesModel;
  const { renderSheetMenu } = groupMenuModel;
  const { setMobileSidebarOpen } = shellLayoutModel;
  const toolsSection = sidebarMounted && (pluginGroups.length > 0 || sidebarPages.length > 0) && (
    <div className="sheet-sidebar__panel sheet-sidebar__tool-section">
      <div className="sheet-sidebar__section">
        <span className="sheet-sidebar__section-title">{t("sidebar.pluginFeatures")}</span>
        {pluginGroups.length > 0 && (
          <Dropdown
            trigger={["click"]}
            align={SIDEBAR_MENU_ALIGN}
            menu={{
              items: [
                groupingItem(groupPluginTables, setPluginGroupingOverride),
                { type: "divider" },
                createMenu(pluginGroups),
              ],
            }}
          >
            <Button
              type="text"
              size="small"
              className="sheet-sidebar__options"
              aria-label={t("sidebar.pluginTableOptions")}
              icon={<MoreOutlined />}
            />
          </Dropdown>
        )}
      </div>
      {pluginGroups.length > 0 && renderSheetMenu(pluginGroups, groupPluginTables)}
      {sidebarPages.length > 0 && (
        <Menu
          mode="inline"
          className="sheet-sidebar__tools sheet-sidebar__menu"
          selectedKeys={activeTool === null ? [] : [activeTool.split("#")[0] ?? activeTool]}
          items={sidebarPages.map((item) => ({
            key: item.key,
            icon: pageIcon(item),
            label: toolTitle(item.tool),
            title: toolTitle(item.tool),
          }))}
          onClick={({ key }) => {
            setMobileSidebarOpen(false);
            const item = sidebarPages.find((item) => item.key === key);
            if (item) openPluginPage(item.pluginId, item.tool);
          }}
        />
      )}
    </div>
  );

  const sidebarBrand = (
    <div className="sheet-sidebar__head">
      <span className="sheet-sidebar__mark">
        <SidebarGlyph name="wave" />
      </span>
      <div className="sheet-sidebar__wordmark">
        <strong>
          MAMEP <small>2026</small>
        </strong>
        <span>{t("sidebar.workbench")}</span>
      </div>
    </div>
  );

  return { sidebarBrand, toolsSection };
}

export function useSidebar(
  connectionActionsModel: ReturnType<typeof useConnectionActions>,
  toolPagesModel: ReturnType<typeof useToolPages>,
  workspaceSelectionModel: ReturnType<typeof useWorkspaceSelection>,
  shellLayoutModel: ReturnType<typeof useShellLayout>,
  tableGroupsModel: ReturnType<typeof useTableGroups>,
  groupMenuModel: ReturnType<typeof useGroupMenu>,
  sheetGroupsModel: ReturnType<typeof useSheetGroups>,
  sidebarToolsModel: ReturnType<typeof useSidebarTools>,
) {
  const { connected, connectionStateLabel } = connectionActionsModel;
  const { host, t } = toolPagesModel;
  const { connectionProfile, selectedSerialHandle, openConnectionSettings } =
    workspaceSelectionModel;
  const { setMobileSidebarOpen, isMobileLayout, sidebarListRef } = shellLayoutModel;
  const { sidebarMounted, tablesSection } = tableGroupsModel;
  const { renderSheetMenu } = groupMenuModel;
  const { coreGroups, groupTables } = sheetGroupsModel;
  const { toolsSection } = sidebarToolsModel;
  const liveConnection = connected ? host?.getCommProperties() : undefined;
  const protocol = liveConnection?.protocol ?? connectionProfile?.protocol ?? "rtu";
  const configuredTarget =
    connectionProfile?.protocol === "tcp"
      ? `${connectionProfile.host}:${connectionProfile.port}`
      : selectedSerialHandle?.label || connectionProfile?.recentPortHint;
  const portLabel = liveConnection?.portLabel || configuredTarget;
  const deviceName = host?.isMockMode
    ? t("sidebar.mockDevice")
    : portLabel === "USB unknown:unknown"
      ? t("connection.serialDevice")
      : portLabel;
  const target = deviceName || connectionStateLabel;
  const connectionSummary = deviceName
    ? `${deviceName} · ${connectionStateLabel}`
    : connectionStateLabel;
  const sidebarFooter = (
    <div className="sheet-sidebar__panel sheet-sidebar__footer">
      <div className="sheet-sidebar__section-title">{t("sidebar.currentConnection")}</div>
      <Tooltip title={connectionSummary}>
        <Button
          className="sheet-sidebar__port"
          type="text"
          aria-label={t("topbar.connectionSettings")}
          aria-description={connectionSummary}
          onClick={() => {
            setMobileSidebarOpen(false);
            openConnectionSettings();
          }}
        >
          <span className="sheet-sidebar__port-icon">
            <SidebarGlyph name="plug" />
          </span>
          <span className="sheet-sidebar__port-label">
            <strong>{target}</strong>
            <small>Modbus {protocol.toUpperCase()}</small>
          </span>
          <SidebarGlyph name="right" className="sheet-sidebar__chevron" />
        </Button>
      </Tooltip>
    </div>
  );

  const sidebarNav = sidebarMounted && (
    <div ref={isMobileLayout ? undefined : sidebarListRef} className="sheet-sidebar__groups">
      <div className="sheet-sidebar__panel">
        {tablesSection}
        {renderSheetMenu(coreGroups, groupTables)}
      </div>
      <TraceSidebar
        sheets={sheetGroupsModel.sheetMeta}
        currentSheet={toolPagesModel.activeTool === null ? sheetGroupsModel.currentSheet : undefined}
        onOpen={() => setMobileSidebarOpen(false)}
      />
      {toolsSection}
    </div>
  );

  return { sidebarNav, sidebarFooter, deviceName };
}
