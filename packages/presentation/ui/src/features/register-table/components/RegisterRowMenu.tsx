import Tooltip from "antd/es/tooltip";
import type { MenuProps } from "antd/es/menu";
import {
  ArrowDownOutlined,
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
