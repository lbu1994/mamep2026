import { createContext } from "react";
import type { SyntheticListenerMap } from "@dnd-kit/core/dist/hooks/utilities";

// ---- dnd-kit 拖拽排序列----
// 首列选行与排序抓手：仅手柄可拖（setActivatorNodeRef + listeners 经 RowContext 传给手柄按钮），
// 行体空白处不触发拖拽，避免与单元格编辑/多选冲突。排序动作经 app-store.moveRowToIndex
// 落到领域层（packages/application/register-table 的 moveRowToIndex，arrayMove 语义）。
export interface RowContextProps {
  setActivatorNodeRef?: (element: HTMLElement | null) => void | undefined;
  listeners?: SyntheticListenerMap | undefined;
}

export const RowContext = createContext<RowContextProps>({});
