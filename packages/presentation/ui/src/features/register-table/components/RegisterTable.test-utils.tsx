import { vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { type RowId, type SheetId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";

export function sheetId(): SheetId {
  const id = useAppStore.getState().workspace.sheets[0]?.sheetId;
  if (id === undefined) throw new Error("missing sheet");
  return id;
}

export function firstRowId(): RowId {
  const rowId = useAppStore.getState().workspace.sheets[0]?.rows[0]?.rowId;
  if (rowId === undefined) throw new Error("missing row");
  return rowId;
}

export async function openRegisterMenu(name: "Table" | "Comm") {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.findByRole("menu", { name });
}

export async function openAddressAdjust() {
  await openRegisterMenu("Table");
  fireEvent.click(screen.getByRole("menuitem", { name: /Address Adjust/ }));
}

/** 构造当前第一行的成功点对象（Record key 需显式 RowId 类型，避免字面量推断为 string）。 */
export function buildRowSuccess(
  kind: "read" | "write",
): Record<RowId, { kind: "read" | "write" } | undefined> {
  return { [firstRowId()]: { kind } };
}

// jsdom 未实现 ResizeObserver（RegisterTable 用它测量表体高度）；最小 stub。
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
export function installResizeObserver() {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
}
