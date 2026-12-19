import Dropdown from "antd/es/dropdown";
import Typography from "antd/es/typography";
import { DndContext } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CellClipboardContext } from "../../editing/cell-clipboard";
import { AllowedTypeOptionsContext } from "../../editing/allowed-type-options";
import { HiddenTypeOptionsContext } from "../../editing/hidden-type-options";
import { RegisterTableRows } from "./RegisterTableRows";
import type { useRegisterTable } from "../../hooks/useRegisterTable";

export function TableBody({ model }: { model: ReturnType<typeof useRegisterTable> }) {
  const { treeRows, tableReady, visibleRows } = model.tableSearchModel;
  const { t, pluginTable } = model.tableContributionsModel;
  const { openCellClipboard, menuRowId, cellTarget, setMenuRowId, setCellTarget } =
    model.tableControlsModel;
  const { handleDragStart, handleDragMove, handleDragEnd, handleDragCancel } = model.rowDragModel;
  const { rowSensors } = model.tableDragModel;
  const { cellMenu, rowMenuItems } = model.tableMenusModel;
  return (
    <>
      {!treeRows.ok ? (
        <div role="alert">{t(treeRows.error.userMessageKey)}</div>
      ) : tableReady ? (
        <AllowedTypeOptionsContext.Provider value={pluginTable?.allowedTypeOptions}>
          <HiddenTypeOptionsContext.Provider value={pluginTable?.hiddenTypeOptions}>
            <CellClipboardContext.Provider value={openCellClipboard}>
              <DndContext
                modifiers={[restrictToVerticalAxis]}
                onDragStart={handleDragStart}
                onDragMove={handleDragMove}
                onDragEnd={handleDragEnd}
                onDragCancel={handleDragCancel}
                sensors={rowSensors}
              >
                <Dropdown
                  trigger={["contextMenu"]}
                  open={menuRowId !== null || cellTarget !== null}
                  onOpenChange={(open) => {
                    if (!open) {
                      setMenuRowId(null);
                      setCellTarget(null);
                    }
                  }}
                  menu={cellTarget ? cellMenu : { items: rowMenuItems }}
                >
                  <div className="register-table__context">
                    <SortableContext
                      items={visibleRows.map((r) => r.rowId)}
                      strategy={verticalListSortingStrategy}
                    >
                      {/* 斑马纹：按行号奇偶交替打类（antd Table 内置能力 rowClassName）。
                  该类经 rc-table 作为 className 传入自定义行组件 MemoRow（...rest 透传），
                  MemoRow 的 memo 比较器已按字符串值比较 className，不会破坏行级性能优化。
                  样式见 apps/web/src/styles/index.css 的 register-table__row--striped 规则。 */}
                      <RegisterTableRows model={model} />
                    </SortableContext>
                  </div>
                </Dropdown>
              </DndContext>
            </CellClipboardContext.Provider>
          </HiddenTypeOptionsContext.Provider>
        </AllowedTypeOptionsContext.Provider>
      ) : (
        <div className="register-table-startup" role="status" aria-label={t("app.loading")}>
          <Typography.Text type="secondary">{t("app.loading")}</Typography.Text>
        </div>
      )}
    </>
  );
}
