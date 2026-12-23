import { App } from "antd";
import type { SheetId } from "@mamep2026/domain";
import { sameDevice } from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import { type Entry, openManager, useDevices, issue } from "./state";
import type { MenuProps } from "antd/es/menu";
import {
  CheckOutlined,
  DatabaseOutlined,
  ToolOutlined,
  ProfileOutlined,
  SyncOutlined,
} from "@ant-design/icons";
export function useOptions(sheetId: SheetId) {
  const entries = useDevices((s) => s.entries);
  const binding = useAppStore(
    (s) => s.workspace.sheets.find((x) => x.sheetId === sheetId)?.device,
  );
  const type = useAppStore(
    (s) => s.workspace.sheets.find((x) => x.sheetId === sheetId)?.type,
  );
  const choices = entries.filter((e) => type && e.types.includes(type));
  const current = choices.find((e) => sameDevice(e, binding));
  const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
  const groups = [...new Set(choices.map((e) => e.group))].map((group) => ({
    label: group,
    options: choices
      .filter((e) => e.group === group)
      .map((e) => ({
        label: e.displayName + " · " + e.version,
        value: e.key,
        entry: e,
      })),
  }));
  function choose(entry: Entry) {
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((x) => x.sheetId === sheetId);
    if (sheet)
      useDevices.setState({
        picker: undefined,
        request: {
          sheet,
          entry,
          upgrade:
            sameDevice(entry, sheet.device) &&
            entry.version !== sheet.device?.version,
        },
      });
  }
  return { binding, choices, current, zh, groups, choose };
}
export function useDeviceMenu(sheetId: SheetId) {
  const { binding, current, zh, groups, choose } = useOptions(sheetId);
  const panel = useDevices((s) => s.panel === sheetId);
  const { message } = App.useApp();
  const update = current && binding?.version !== current.version;
  async function detach() {
    try {
      const { preview, changeSheet } = await import("./changes");
      const sheet = useAppStore
        .getState()
        .workspace.sheets.find((x) => x.sheetId === sheetId);
      if (!sheet || sheet.device !== binding) return;
      changeSheet(sheet, preview(sheet, undefined, "detach").after);
      useDevices.setState({ panel: undefined });
      const { feedback } = await import("./feedback");
      feedback(
        message,
        zh
          ? "已解除关联，保留表格配置和备注"
          : "Unlinked. Table settings and notes kept.",
      );
    } catch (e) {
      void message.error(issue(e));
    }
  }
  const options: NonNullable<MenuProps["items"]> = groups.map((group) => ({
    type: "group",
    label: group.label,
    children: group.options.map(({ label, value, entry }) => ({
      key: "device:" + value,
      label,
      title: entry.pluginId + " · " + entry.deviceId,
      icon: entry === current ? <CheckOutlined aria-hidden /> : null,
      onClick: () => choose(entry),
    })),
  }));
  if (current)
    options.push({
      key: "device-info",
      label: zh ? "查看当前设备资料" : "View device details",
      onClick: () => openManager(current.key),
    });
  if (binding)
    options.push({
      key: "unlink",
      label: zh ? "解除关联" : "Unlink device",
      onClick: () => void detach(),
    });
  if (!groups.length || (binding && !current))
    options.push({
      key: "install",
      label: zh ? "管理插件" : "Manage plugins",
      onClick: () => void import("./feedback").then((m) => m.openDeviceSettings()),
    });
  const detail = binding
    ? binding.displayName +
      (current ? "" : zh ? "（不可用）" : " (Unavailable)")
    : zh
      ? "无"
      : "None";
  const items: NonNullable<MenuProps["items"]> = [
    {
      key: "device-picker",
      popupClassName: "register-command-submenu",
      icon: <DatabaseOutlined aria-hidden />,
      label: (
        <span>
          {zh ? "选择设备" : "Select device"} <small>{detail}</small>
        </span>
      ),
      children: options,
    },
    {
      key: "device-manager",
      label: zh ? "设备管理" : "Device Manager",
      icon: <ToolOutlined aria-hidden />,
      onClick: () => openManager(current?.key),
    },
    ...(current
      ? [
          {
            key: "device-match",
            icon: <SyncOutlined aria-hidden />,
            label: update
              ? zh
                ? "需要更新"
                : "Update Required"
              : zh
                ? "匹配全部寄存器"
                : "Match All Registers",
            onClick: () => choose(current),
          },
        ]
      : []),
    {
      key: "device-browser",
      icon: panel ? (
        <CheckOutlined aria-hidden />
      ) : (
        <ProfileOutlined aria-hidden />
      ),
      label: zh ? "寄存器浏览器" : "Register Browser",
      onClick: () =>
        useDevices.setState({ panel: panel ? undefined : sheetId }),
    },
  ];
  return { items, title: zh ? "设备" : "Device" };
}
