import { useCallback, useContext } from "react";
import { HolderOutlined } from "@ant-design/icons";
import { RowContext } from "./row-context";

/** The native checkbox handles selection (including Shift ranges); its visible face is the grip. */
export function RowGrip({ children }: { children: React.ReactNode }) {
  const { setActivatorNodeRef, listeners } = useContext(RowContext);
  const bind = useCallback(
    (node: HTMLSpanElement | null) => {
      setActivatorNodeRef?.(node?.querySelector("input") ?? null);
    },
    [setActivatorNodeRef],
  );
  return (
    <span ref={bind} {...listeners} className="register-table__row-grip">
      <HolderOutlined aria-hidden />
      {children}
    </span>
  );
}
