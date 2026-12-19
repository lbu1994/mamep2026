import { memo } from "react";
import type { RowId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { useDeferredCellPlaceholder } from "../shared/deferred-render";
import { DeferredCellPlaceholder } from "./DeferredCellPlaceholder";
import { EditableCellValue } from "../editing/EditableCellValue";

interface CommentCellProps {
  rowId: RowId;
  comment: string;
  ariaLabel: string;
}

export const CommentCell = memo(function CommentCell(props: CommentCellProps) {
  const placeholder = useDeferredCellPlaceholder();
  return placeholder ? (
    <DeferredCellPlaceholder className="register-table__virtual-placeholder--text">
      <span className="register-table__editable-cell-value-wrap__text">{props.comment}</span>
    </DeferredCellPlaceholder>
  ) : (
    <CommentControl {...props} />
  );
});

function CommentControl({ rowId, comment, ariaLabel }: CommentCellProps): React.ReactNode {
  // 可撤销（TECH_DESIGN §24.4）：改备注经 store.setRowComment 入撤销栈。
  const setRowComment = useAppStore((s) => s.setRowComment);
  return (
    <EditableCellValue
      value={comment}
      columnKey="comment"
      ariaLabel={ariaLabel}
      onCommit={(value) => setRowComment(rowId, value)}
    />
  );
}
