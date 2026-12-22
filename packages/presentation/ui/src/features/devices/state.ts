import { create } from "zustand";
import {
  sameDevice,
  type DeviceBinding,
  type DeviceDescription,
  type RegisterSheet,
  type RowId,
  type SheetId,
} from "@mamep2026/domain";
import type { DeviceIndex } from "@mamep2026/register-table";
import { useToolWindows } from "../plugin/tool-windows";
export const managerKey = "tool:device-manager";
export interface Entry extends DeviceBinding {
  key: string;
  group: string;
  source: string;
  types: string[];
  load: () => DeviceDescription;
  index: (sheet: Pick<RegisterSheet, "type" | "addressLayout">) => DeviceIndex;
}
interface DeviceState {
  installing?: boolean;
  pluginSettings?: boolean;
  picker?: SheetId | undefined;
  locate?: { sheetId: SheetId; rows: RowId[] } | undefined;
  request?: import("./Preview").Request | undefined;
  entries: Entry[];
  indexes: Map<SheetId, DeviceIndex>;
  panel?: SheetId | undefined;
  detail?: RowId | undefined;
  focus?: {
    register?: string | undefined;
    key: string;
    doc?: string | undefined;
  };
  error?: string | undefined;
}
export const useDevices = create<DeviceState>(() => ({
  entries: [],
  indexes: new Map(),
}));
export function openManager(key?: string, doc?: string, register?: string) {
  if (key)
    useDevices.setState({ focus: { key, doc, register }, detail: undefined });
  useToolWindows.getState().activate(managerKey);
}
export function lookup(sheet: RegisterSheet) {
  const index = useDevices.getState().indexes.get(sheet.sheetId);
  if (
    index &&
    sameDevice(index.binding, sheet.device) &&
    index.binding.version === sheet.device?.version
  )
    return index;
}
export function findRow(id: RowId, sheets: RegisterSheet[]) {
  for (const sheet of sheets) {
    const index = lookup(sheet);
    if (!index) continue;
    const row = sheet.rows.find((r) => r.rowId === id);
    if (row) return { row, sheet, index };
  }
}
export function issue(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function focusTableMenu() {
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLElement>(
        ".ant-tabs-content-active .table-menu-trigger:not(.table-menu-trigger--comm)",
      )
      ?.focus(),
  );
}
