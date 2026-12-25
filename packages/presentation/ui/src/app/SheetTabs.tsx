import {DeviceDialogs} from "../features/devices/Toolbar";
import {DeviceSplit} from "../features/devices/DeviceSplit";
import {managerKey} from "../features/devices/state";
import { useDevices } from "../features/devices/state";
import { DeviceBridge } from "../features/devices/Bridge";
import { lazy, Suspense, type ReactNode } from "react";
import Dropdown from "antd/es/dropdown";
import Button from "antd/es/button";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../state/app-store";
import Empty from "antd/es/empty";
import Tabs from "antd/es/tabs";
import Typography from "antd/es/typography";
import { SidebarGlyph } from "../assets/SidebarGlyph";
import type { SheetId } from "@mamep2026/domain";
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
}: {
  model: ReturnType<typeof useWorkbench>;
}) {
  const panel = useDevices((s) => s.panel);
  const { currentSheet, sheetMeta, renameSheet } = model.sheetGroupsModel;
  const { toolItems, activeTool, toolWindows, t, deferStartupContent } = model.toolPagesModel;
  const { workspaceContentReady, registerTableContentReady } = model.shellStartupModel;
  const { setActiveSheetId } = model.workspaceSelectionModel;
  const { closeSheet, tabRenamingSheetId, setTabRenamingSheetId, isMobileLayout } = model.shellLayoutModel;
  const { sheetMenu, startTabRename } = model.sheetNavigationModel;
  const activeKey = activeTool ?? currentSheet?.sheetId ?? "";
  const openSheets = sheetMeta
    .map((sheet, index) => ({ sheet, index }))
    .filter(({ sheet }) => sheet.open);
  function activateTab(key: string) {
    if (key.startsWith("tool:")) toolWindows.activate(key);
    else {
      toolWindows.activate(null);
      setActiveSheetId(key as SheetId);
    }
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
          tabBarExtraContent={isMobileLayout && openSheets.length + toolItems.length > 1 ? (
            <label className="sheet-tab__picker">
              <SidebarGlyph name="right" />
              <select
                aria-label={t("mobile.switchTab")}
                value={activeKey}
                onChange={(event) => activateTab(event.currentTarget.value)}
              >
                {openSheets.map(({ sheet }) => (
                  <option key={sheet.sheetId} value={sheet.sheetId}>{sheet.name}</option>
                ))}
                {toolItems.map(({ key, title }) => (
                  <option key={key} value={key}>{title}</option>
                ))}
              </select>
            </label>
          ) : undefined}
          onEdit={(targetKey) => {
            // 页签「×」= 非破坏性关闭（表仍保留在侧边栏，可从侧边栏重新打开）。
            // hideAdd 后不存在 add 动作，此处仅处理 remove。
            if (typeof targetKey === "string") {
              if (targetKey.startsWith("tool:")) toolWindows.close(targetKey);
              else closeSheet(targetKey as SheetId);
            }
          }}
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
                        title={sheet.name}
                        onDoubleClick={() => startTabRename(sheet.sheetId)}
                      >
                        <SidebarGlyph name="sheet" className="sheet-item__glyph" />
                        <TabName name={sheet.name} />
                      </span>
                    )}
                  </Dropdown>
                ),
                children: (
                  <>
                    {registerTableContentReady && (activeTool === null || activeTool === managerKey) ? (
                      <Suspense
                        fallback={
                          <div
                            className="register-table-startup"
                            role="status"
                            aria-label={t("app.loading")}
                          >
                            <Typography.Text type="secondary">{t("app.loading")}</Typography.Text>
                          </div>
                        }
                      >
                        <RegisterTable sheetId={sheet.sheetId} deferBody={deferStartupContent} />
                      </Suspense>
                    ) : (
                      <div
                        className="register-table-startup"
                        role="status"
                        aria-label={t("app.loading")}
                      >
                        <Typography.Text type="secondary">{t("app.loading")}</Typography.Text>
                      </div>
                    )}
                  </>
                ),
              })),
            ...toolItems,
          ]}
        />
      ) : currentSheet === undefined && workspaceContentReady ? (
        <EmptyTables />
      ) : (
        <div className="register-table-startup" role="status" aria-label={t("app.loading")}>
          <Typography.Text type="secondary">{t("app.loading")}</Typography.Text>
        </div>
      )}
      </DeviceSplit>
    </div>
  );
}
