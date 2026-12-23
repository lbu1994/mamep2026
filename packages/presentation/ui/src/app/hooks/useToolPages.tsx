import type { PageContribution } from "@mamep2026/plugin-api/host";
import { useToolWindows, toolWindowKey } from "../../features/plugin/tool-windows";
import { ToolOutlined } from "@ant-design/icons";
import { managerKey } from "../../features/devices/state";
import { Manager } from "../SheetTabs";
import { SidebarGlyph } from "../../assets/SidebarGlyph";
import { Suspense, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { usePluginContributions } from "../../features/plugin/use-contributions";
import { useAppStore } from "../../state/app-store";
import { PluginPageHost } from "../LazyPluginPage";
import { TabName } from "../SheetTabs";
import type { MamepAppProps } from "../MamepApp";


export function useToolPages(props: MamepAppProps) {
  const {
    deferStartupContent = false,
    performanceSettings,
    showPerformanceSettings = false,
    requestPerformanceSettings,
  } = props;
  const { t, i18n } = useTranslation();
  const host = useAppStore((s) => s.host);
  // Host 装配状态（启动骨架）：宿主实现按运行时平台动态加载期间显示占位。
  const hostStatus = useAppStore((s) => s.hostStatus);
  const toolContributions = usePluginContributions<PageContribution[]>(host, "pages");
  const toolWindows = useToolWindows();
  const toolWorkspaceId = useAppStore((state) => state.workspace.workspaceId);
  const availableTools = toolContributions.flatMap(({ pluginId, payload }) =>
    payload.map((tool) => ({
      pluginId,
      tool,
      key: toolWindowKey(pluginId, tool.id),
    })),
  );
  const sidebarPages = availableTools.filter((item) => item.tool.placement === "sidebar");
  const instances = toolWindows.open.flatMap((key) => {
    const page = availableTools.find((item) => item.key === key || key.startsWith(item.key + "#"));
    return page ? [{ ...page, key }] : [];
  });
  const toolKeys = JSON.stringify([
    ...instances.map((item) => item.key),
    managerKey,
  ]);
  useEffect(() => {
    useToolWindows.getState().retain(JSON.parse(toolKeys) as string[]);
  }, [toolKeys]);
  useEffect(
    () =>
      host?.pluginRegistry.subscribe((event) => {
        if (
          event.type === "unregistered" ||
          (event.type === "enabled-changed" && !event.enabled) ||
          (event.type === "lifecycle-changed" && event.state === "failed")
        ) {
          const windows = useToolWindows.getState();
          for (const key of windows.open) {
            if (key.startsWith(toolWindowKey(event.pluginId, ""))) windows.close(key);
          }
        }
      }),
    [host],
  );
  const activeTool =
    toolWindows.active !== null &&
    (toolWindows.active === managerKey ||
      instances.some((item) => item.key === toolWindows.active))
      ? toolWindows.active
      : null;
  const toolTitle = (tool: PageContribution) =>
    i18n.language.startsWith("zh")
      ? (tool.title["zh-CN"] ?? tool.title["en-US"])
      : tool.title["en-US"];
  function pageIcon({ pluginId, tool }: { pluginId: string; tool: PageContribution }) {
    const icon =
      tool.icon &&
      host?.pluginRegistry.pageAccess(pluginId)?.resources.find((item) => item.path === tool.icon);
    if (!icon) return <ToolOutlined aria-hidden />;
    const source =
      icon.type === "svg"
        ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(icon.content)
        : "data:image/png;base64," + icon.content;
    return <img alt="" width={16} height={16} src={source} />;
  }
  const managerTitle = i18n.language.startsWith("zh") ? "设备管理" : "Device Manager";
  const toolItems = instances
    .filter((item) => toolWindows.open.includes(item.key))
    .map((item) => ({
      key: item.key,
      title: toolTitle(item.tool),
      label: (
        <span className="sheet-tab__label" title={toolTitle(item.tool)}>
          {pageIcon(item)}
          <TabName name={toolTitle(item.tool)} />
        </span>
      ),
      children:
        host === null ||
        (item.key !== activeTool && item.tool.retention === "dispose-on-hide") ? null : (
          <Suspense fallback={null}>
            <PluginPageHost
              key={`${toolWorkspaceId}:${item.key}`}
              host={host}
              pluginId={item.pluginId}
              page={item.tool}
              windowKey={item.key}
              isActive={item.key === activeTool}
            />
          </Suspense>
        ),
    }));

  return {
    toolItems: toolWindows.open.includes(managerKey)
      ? [
          ...toolItems,
          {
            key: managerKey,
            title: managerTitle,
            label: (
              <span className="sheet-tab__label">
                <SidebarGlyph name="sheet" className="sheet-item__glyph" />
                {managerTitle}
              </span>
            ),
            children: (
              <Suspense>
                <Manager />
              </Suspense>
            ),
          },
        ]
      : toolItems,
    activeTool,
    toolWindows,
    t,
    deferStartupContent,
    host,
    performanceSettings,
    showPerformanceSettings,
    hostStatus,
    requestPerformanceSettings,
    sidebarPages,
    pageIcon,
    toolTitle,
  };
}
