import { Modal, Select } from "antd";
import { focusTableMenu, useDevices, type Entry } from "./state";
import { useOptions } from "./useDeviceMenu";
import { lazy, Suspense, useEffect, useRef } from "react";
import { type SheetId, type DeviceBinding } from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
const Preview = lazy(() => import("./Preview"));

export function DeviceDialogs({ sheetId }: { sheetId: SheetId }) {
  const { binding, current, groups, zh, choose, choices } = useOptions(sheetId);
  const request = useDevices((s) =>
    s.request?.sheet.sheetId === sheetId ? s.request : undefined,
  );
  const picker = useDevices((s) => s.picker === sheetId);
  useUpgradePrompt(sheetId, binding, current);
  function close() {
    useDevices.setState({ request: undefined, picker: undefined });
    focusTableMenu();
  }
  if (picker)
    return (
      <Modal
        open
        onCancel={close}
        footer={null}
        title={zh ? "选择设备" : "Select device"}
      >
        <Select
          style={{ width: "100%" }}
          autoFocus
          defaultOpen
          options={groups}
          value={current?.key}
          aria-label={zh ? "设备" : "Device"}
          onChange={(key) => {
            const entry = choices.find((x) => x.key === key);
            if (entry) choose(entry);
          }}
        />
      </Modal>
    );
  return request ? (
    <Suspense>
      <Preview request={request} close={close} />
    </Suspense>
  ) : null;
}
function useUpgradePrompt(
  sheetId: SheetId,
  binding: DeviceBinding | undefined,
  current: Entry | undefined,
) {
  const active = useAppStore(
    (s) => (s.activeSheetId ?? s.workspace.activeSheetId) === sheetId,
  );
  const asked = useRef("");
  const versionKey =
    current && binding && current.version !== binding.version
      ? JSON.stringify([sheetId, current.key, binding.version, current.version])
      : "";
  useEffect(() => {
    if (!versionKey) {
      asked.current = "";
      return;
    }
    if (
      useDevices.getState().installing ||
      !active ||
      !current ||
      asked.current === versionKey ||
      useDevices.getState().request
    )
      return;
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === sheetId);
    if (sheet) {
      asked.current = versionKey;
      useDevices.setState({
        request: { sheet, entry: current, upgrade: true },
      });
    }
  }, [versionKey, current, active, sheetId]);
}
