import type { feedback } from "../../devices/feedback";
import { useAppStore } from "../../../state/app-store";
import { useDevices, findRow, openManager } from "../../devices/state";
import { sameDevice } from "@mamep2026/domain";
import Tooltip from "antd/es/tooltip";
import type { MenuProps } from "antd/es/menu";
import {
  ArrowDownOutlined,
  SyncOutlined,
  FileTextOutlined,
  UndoOutlined,
  ArrowUpOutlined,
  CopyOutlined,
  DeleteOutlined,
  PlusOutlined,
  LineChartOutlined,
  ScissorOutlined,
  SnippetsOutlined,
} from "@ant-design/icons";
import type { TFunction } from "i18next";
import type { RowId } from "@mamep2026/domain";

/** 行级右键菜单回调：动作复用 app-store action，不重复实现业务逻辑。 */
export interface RowMenuActions {
  message?: Parameters<typeof feedback>[0];
  onOpenTrace: (rowId: RowId) => void;
  onInsertAbove: (rowId: RowId) => void;
  onInsertBelow: (rowId: RowId) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onDelete: () => void;
}

export interface RowMenuContext {
  /** 右键目标行；保证已包含在当前选中集合中。 */
  rowId: RowId;
  /** 当前选中行数（供菜单项提示）。 */
  selectionCount: number;
  /** Translation key explaining why this row cannot create a Trace window. */
  traceDisabledReason: string | null;
}

/**
 * Build the row menu for Trace, insertion, movement, clipboard, and deletion.
 * Actions use the store; deletion retains its existing confirmation policy.
 */
export function buildRowMenuItems(
  t: TFunction,
  ctx: RowMenuContext,
  actions: RowMenuActions,
): NonNullable<MenuProps["items"]> {
  return [
    ...deviceMenu(ctx.rowId, actions.message),
    {
      key: "openTrace",
      icon: <LineChartOutlined aria-hidden />,
      label:
        ctx.traceDisabledReason === null ? (
          t("table.openTrace")
        ) : (
          <Tooltip title={t(ctx.traceDisabledReason)}>
            <span>{t("table.openTrace")}</span>
          </Tooltip>
        ),
      disabled: ctx.traceDisabledReason !== null,
      onClick: () => actions.onOpenTrace(ctx.rowId),
    },
    { type: "divider" },
    {
      key: "insertAbove",
      label: t("table.insertRowAbove"),
      icon: <PlusOutlined />,
      onClick: () => actions.onInsertAbove(ctx.rowId),
    },
    {
      key: "insertBelow",
      label: t("table.insertRowBelow"),
      icon: <PlusOutlined />,
      onClick: () => actions.onInsertBelow(ctx.rowId),
    },
    { type: "divider" },
    {
      key: "moveUp",
      label: t("table.moveUp"),
      icon: <ArrowUpOutlined />,
      onClick: () => actions.onMoveUp(),
    },
    {
      key: "moveDown",
      label: t("table.moveDown"),
      icon: <ArrowDownOutlined />,
      onClick: () => actions.onMoveDown(),
    },
    { type: "divider" },
    {
      key: "copy",
      label: t("table.copyRow"),
      icon: <CopyOutlined />,
      onClick: () => actions.onCopy(),
    },
    {
      key: "cut",
      label: t("table.cutRow"),
      icon: <ScissorOutlined />,
      onClick: () => actions.onCut(),
    },
    {
      key: "paste",
      label: t("table.pasteRow"),
      icon: <SnippetsOutlined />,
      onClick: () => actions.onPaste(),
    },
    { type: "divider" },
    {
      key: "delete",
      label: t("table.deleteRow"),
      icon: <DeleteOutlined />,
      danger: true,
      onClick: () => actions.onDelete(),
    },
  ];
}

function deviceMenu(rowId: RowId, message: RowMenuActions["message"]): NonNullable<MenuProps["items"]> {
  const state = useAppStore.getState();
  const info = findRow(rowId, state.workspace.sheets);
  if (!info) return [];
  const { sheet, row, index } = info;
  const entry = useDevices
    .getState()
    .entries.find((e) => sameDevice(e, sheet.device));
  if (!entry) return [];
  const zh = state.workspace.preferences.language === "zh-CN";
  const doc = index.byId.get(row.definition?.id ?? "")?.register
    .documentationId;
  const ids = new Set([...state.selectedRowIds, rowId]);
  const items: NonNullable<MenuProps["items"]> = [
    {
      key: "match",
      icon: <SyncOutlined aria-hidden />,
      label: zh ? "匹配设备定义" : "Match Device Definition",
      onClick: () => useDevices.setState({ request: { sheet, entry, ids } }),
    },
  ];
  if(row.definition?.id)items.push({key:"register-detail",icon:<FileTextOutlined aria-hidden/>,label:zh?"查看寄存器详情":"View Register Details",onClick:()=>useDevices.setState({detail:rowId})});
  if (doc)
    items.push({
      key: "doc",
      icon: <FileTextOutlined aria-hidden />,
      label: zh ? "查看寄存器文档" : "View Register Documentation",
      onClick: () => openManager(entry.key, doc),
    });
  if (row.definition?.overrides?.length) {
    const labels = zh
      ? { name: "名称", dataType: "数据类型", unit: "单位", byteOrder: "字节序", wordOrder: "字序" }
      : { name: "name", dataType: "data type", unit: "unit", byteOrder: "byte order", wordOrder: "word order" };
    for (const field of [...row.definition.overrides, undefined]) {
      items.push({
        key: "reset-" + field,
        icon: <UndoOutlined aria-hidden />,
        label:
          field ? (zh ? "恢复" : "Restore ") + labels[field] : zh ? "恢复整行" : "Restore Entire Row",
        onClick: async () => {
          try {
          const { preview, changeSheet } =
            await import("../../devices/changes");
          changeSheet(
            sheet,
            preview(
              sheet,
              entry,
              "all",
              new Set([rowId]),
              field ? new Map([[rowId, new Set([field])]]) : undefined,
            ).after,
          );
          if(message){
            const {feedback}=await import("../../devices/feedback");
            feedback(message,zh?"已恢复设备定义":"Device definition restored");
          }
          } catch(error) {
            if(!message)throw error;
            void message.error(error instanceof Error ? error.message : String(error));
          }
        },
      });
    }
  }
  return items;
}
