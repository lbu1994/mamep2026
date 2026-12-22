import type { App } from "antd";
import type { RowId, SheetId } from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import { useToolWindows } from "../plugin/tool-windows";
import { useDevices, openManager } from "./state";

type Messages = ReturnType<typeof App.useApp>["message"];
export function feedback(
  message: Messages,
  text: string,
  target?: { sheetId: SheetId; rows: RowId[] },
) {
  const entry = useAppStore.getState().undoStack.at(-1);
  const key = "device-change";
  function Actions() {
    const visible = useAppStore(
      (s) =>
        !target ||
        target.sheetId === (s.activeSheetId ?? s.workspace.activeSheetId),
    );
    const canUndo = useAppStore((s) => !!entry && s.undoStack.at(-1) === entry);
    const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
    return (
      <span className="device-feedback">
        {text}
        {visible && canUndo && target && (
          <button
            onClick={() => {
              const s = useAppStore.getState();
              if (
                (s.activeSheetId ?? s.workspace.activeSheetId) !==
                target.sheetId
              )
                return;
              useDevices.setState({
                locate: target,
                ...(window.matchMedia("(max-width:1023px)").matches
                  ? { panel: undefined }
                  : {}),
              });
              message.destroy(key);
            }}
          >
            {zh ? "定位" : "Locate"}
          </button>
        )}
        {canUndo && (
          <button
            onClick={() => {
              const s = useAppStore.getState();
              if (s.undoStack.at(-1) === entry) s.undo();
              message.destroy(key);
            }}
          >
            {zh ? "撤销" : "Undo"}
          </button>
        )}
      </span>
    );
  }
  message.destroy("device-installed");
  void message.success({ key, content: <Actions />, duration: 5 });
}

export function installed(message: Messages, pluginId: string, label: string) {
  const zh = useAppStore.getState().workspace.preferences.language === "zh-CN";
  const key = "device-installed";
  function next(browse: boolean) {
    const store = useAppStore.getState();
    const sheet = store.workspace.sheets.find(
      (s) =>
        s.sheetId === (store.activeSheetId ?? store.workspace.activeSheetId),
    );
    const entries = useDevices.getState().entries;
    store.setSettingsModalOpen(false);
    message.destroy(key);
    if (
      browse ||
      !sheet ||
      !entries.some((e) => e.types.includes(sheet.type))
    ) {
      openManager(entries.find((e) => e.pluginId === pluginId)?.key);
    } else {
      useToolWindows.getState().activate(null);
      useDevices.setState({ picker: sheet.sheetId });
    }
  }
  void message.success({
    key,
    duration: 6,
    content: (
      <span className="device-feedback">
        {label}
        <button onClick={() => next(true)}>
          {zh ? "查看设备资料" : "View device"}
        </button>
        <button onClick={() => next(false)}>
          {zh ? "返回表格选择设备" : "Select in table"}
        </button>
      </span>
    ),
  });
}

export function openDeviceSettings() {
  useDevices.setState({ pluginSettings: true });
  useAppStore.getState().setSettingsModalOpen(true);
}
