import { DeviceDialogs } from "../features/devices/Toolbar";
import { DeviceSplit } from "../features/devices/DeviceSplit";
import { managerKey, useDevices } from "../features/devices/state";
import { DeviceBridge } from "../features/devices/Bridge";
import { lazy, Suspense, type ReactNode } from "react";
import Dropdown from "antd/es/dropdown";
import Button from "antd/es/button";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../state/app-store";
import Empty from "antd/es/empty";
import Tabs from "antd/es/tabs";
import Typography from "antd/es/typography";
import { createPortal } from "react-dom";
import { theme } from "antd";
import { SheetGlyph } from "../assets/SidebarGlyph";
import { TabPicker } from "./TabPicker";
import { isCoreSheetType, type SheetId } from "@mamep2026/domain";
import { SheetNameEditor } from "../features/sheet/SheetNameEditor";
import type { useWorkbench } from "./hooks/useWorkbench";

// 启动即并行请求表格块，但仅在工作区外壳提交后才挂载。这样避免动态 import
// 在首屏后才开始形成网络瀑布，也不把表格及其依赖放入入口 modulepreload。
const registerTableModule = import("../features/register-table/components/RegisterTable");

export const Manager = lazy(() => import("../features/devices/Manager"));
const Browser = lazy(() => import("../features/devices/Browser"));
const RegisterTable = lazy(() =>
  registerTableModule.then((m) => ({ default: m.RegisterTable })),
);

export function TabName({ name }: { name: string }): ReactNode {
  // 长表名省略时保留末尾编号，便于区分同名系列。
  const suffix = name.match(/\s*\d{1,6}$/u)?.[0] ?? "";
  return (
    <>
      <span className="sheet-tab__stem">{name.slice(0, name.length - suffix.length)}</span>
      {suffix && <span className="sheet-tab__suffix">{suffix}</span>}
    </>
  );
}

function EmptyTables() {
  const { t } = useTranslation();
  const addSheet = useAppStore((state) => state.addSheet);
  const undo = useAppStore((state) => state.undo);
  const redo = useAppStore((state) => state.redo);
  const canUndo = useAppStore((state) => state.undoStack.length > 0);
  const canRedo = useAppStore((state) => state.redoStack.length > 0);
  const hasSheets = useAppStore((state) => state.workspace.sheets.length > 0);
  return (
    <div className="register-table-empty">
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("table.noOpenSheets")}>
        <Typography.Text type="secondary">
          {t(hasSheets ? "table.noOpenSheetsHint" : "table.noSheetsHint")}
        </Typography.Text>
        <div className="register-table-empty__actions">
          <Button type="primary" onClick={() => addSheet()}>{t("table.newHoldingTable")}</Button>
          {canUndo && <Button onClick={undo}>{t("table.undo")}</Button>}
          {canRedo && <Button onClick={redo}>{t("table.redo")}</Button>}
        </div>
      </Empty>
    </div>
  );
}

export function SheetTabs({
  model,
  tabSlot,
}: {
  tabSlot: HTMLDivElement | null;
  model: ReturnType<typeof useWorkbench>;
}) {
  const { hashId } = theme.useToken();
  const panel = useDevices((s) => s.panel);
  const { currentSheet, sheetMeta, renameSheet } = model.sheetGroupsModel;
  const { toolItems, activeTool, toolWindows, t, deferStartupContent } = model.toolPagesModel;
  const { workspaceContentReady, registerTableContentReady } = model.shellStartupModel;
  const { setActiveSheetId } = model.workspaceSelectionModel;
  const { closeSheet, tabRenamingSheetId, setTabRenamingSheetId } = model.shellLayoutModel;
  const { sheetMenu, startTabRename } = model.sheetNavigationModel;
  const activeKey = activeTool ?? currentSheet?.sheetId ?? "";
  const loading = (
    <div className="register-table-startup" role="status" aria-label={t("app.loading")}>
      <Typography.Text type="secondary">{t("app.loading")}</Typography.Text>
    </div>
  );
  const openSheets = sheetMeta
    .map((sheet, index) => ({ sheet, index }))
    .filter(({ sheet }) => sheet.open);
  function closeTab(key: string) {
    if (key.startsWith("tool:")) toolWindows.close(key);
    else closeSheet(key as SheetId);
  }
  function activateTab(key: string) {
    if (key.startsWith("tool:")) toolWindows.activate(key);
    else {
      toolWindows.activate(null);
      setActiveSheetId(key as SheetId);
    }
  }
  // 仅展开搜索浮层时解析类型名称，避免启动时遍历表和插件分组。
  function tabEntries() {
    const titles = new Map(model.sheetGroupsModel.sheetGroups.map((group) => [group.sheetType, group.titleKey]));
    return [
      ...openSheets.map(({ sheet }) => ({
        key: sheet.sheetId,
        name: sheet.name,
        detail: t(titles.get(sheet.type) ?? "sidebar.registerTables"),
        icon: <SheetGlyph type={sheet.type} />,
      })),
      ...toolItems.map(({ key, title }) => ({
        key, name: title,
        detail: key === managerKey ? t("sidebar.workspace") : t("sidebar.pluginFeatures"),
      })),
    ];
  }
  return (
    <div className="register-table-wrap">
      <DeviceBridge />
      {currentSheet && !activeTool && <DeviceDialogs key={currentSheet.sheetId} sheetId={currentSheet.sheetId}/>}
      <DeviceSplit browser={panel && panel===currentSheet?.sheetId && !activeTool ? <Suspense><Browser sheetId={panel}/></Suspense> : null}>
      {(currentSheet !== undefined || toolItems.length > 0) &&
      workspaceContentReady ? (
        <Tabs
          type="editable-card"
          size="small"
          className="register-table-tabs"
          hideAdd
          activeKey={activeKey}
          onChange={activateTab}
          tabBarGutter={4}
          // 只把导航移到外壳。内容仍归 Tabs 管理，设备浏览器只分割表格区。
          renderTabBar={(props, Bar) => tabSlot ? createPortal(
            <div className={`workspace-tabs ant-tabs ant-tabs-top ant-tabs-card ant-tabs-small ${hashId}`}>
              <Bar {...props} />
              {openSheets.length + toolItems.length > 1 && (
                <TabPicker
                  activeKey={activeKey}
                  activate={activateTab}
                  close={closeTab}
                  entries={tabEntries}
                />
              )}
            </div>,
            tabSlot,
          ) : <></>}
          onEdit={(key) => { if (typeof key === "string") closeTab(key); }}
          items={[
            ...openSheets.map(({ sheet, index }) => ({
                key: sheet.sheetId,
                label: (
                  <Dropdown
                    trigger={["contextMenu"]}
                    menu={{
                      items: sheetMenu(sheet.sheetId, index, "tab"),
                    }}
                  >
                    {tabRenamingSheetId === sheet.sheetId ? (
                      <SheetNameEditor
                        className="sheet-tab__input"
                        name={sheet.name}
                        autoFocus
                        onCommit={(name) => {
                          renameSheet(sheet.sheetId, name);
                          setTabRenamingSheetId(null);
                        }}
                        onCancel={() => setTabRenamingSheetId(null)}
                      />
                    ) : (
                      <span
                        className="sheet-tab__label"
                        title={[t("sidebar.workspace"), t(isCoreSheetType(sheet.type)
                          ? "sidebar.registerTables" : "sidebar.pluginFeatures"), sheet.name].join(" › ")}
                        onDoubleClick={() => startTabRename(sheet.sheetId)}
                      >
                        <SheetGlyph type={sheet.type} />
                        <TabName name={sheet.name} />
                      </span>
                    )}
                  </Dropdown>
                ),
                children: registerTableContentReady && (activeTool === null || activeTool === managerKey) ? (
                  <Suspense fallback={loading}>
                    <RegisterTable sheetId={sheet.sheetId} deferBody={deferStartupContent} />
                  </Suspense>
                ) : loading,
              })),
            ...toolItems,
          ]}
        />
      ) : currentSheet === undefined && workspaceContentReady ? (
        <EmptyTables />
      ) : loading}
      </DeviceSplit>
    </div>
  );
}
