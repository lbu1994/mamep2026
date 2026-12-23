import { type ReactNode } from "react";
import Tooltip from "antd/es/tooltip";

/** 简称和被截断的分组标题均可通过悬停或聚焦查看全称。 */
export function SidebarGroupTitle({ title, label }: { title: string; label: string }): ReactNode {
  return (
    <Tooltip title={title} placement="right" trigger={["hover", "focus"]}>
      <span className="sheet-sidebar__group-title" tabIndex={0} aria-label={title}>
        {label}
      </span>
    </Tooltip>
  );
}
