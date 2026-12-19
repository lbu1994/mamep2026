import type { PageContribution } from "@mamep2026/plugin-api/host";
import {
  useToolWindows,
  toolWindowKey,
  openPluginPage,
} from "../features/plugin/tool-windows";
import { ToolOutlined } from "@ant-design/icons";
import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useShallow } from "zustand/react/shallow";
import { useTranslation } from "react-i18next";
import type { MenuProps } from "antd/es/menu";
import { App as AntApp } from "antd";
import Button from "antd/es/button";
import ConfigProvider from "antd/es/config-provider";
import Drawer from "antd/es/drawer";
import Dropdown from "antd/es/dropdown";
import Empty from "antd/es/empty";
import Layout from "antd/es/layout";
import Menu from "antd/es/menu";
import Modal from "antd/es/modal";
import Splitter from "antd/es/splitter";
import Tabs from "antd/es/tabs";
import Tooltip from "antd/es/tooltip";
import Typography from "antd/es/typography";
import { SidebarGlyph } from "../assets/SidebarGlyph";
import { usePluginContributions } from "../features/plugin/use-contributions";
import {
  deriveAppliedPrimary,
  findThemeColorOption,
  resolveThemeColorSeed,
  themeConfigForColorSeed,
  type ThemeContribution,
} from "../features/plugin/theme-contributions";
import {
  protocolForSheetType,
  type TableTypeContribution,
} from "../features/plugin/plugin-registries";
import { useAfterFirstPaint } from "./after-first-paint";
import { markUiStartup } from "./startup-marks";
import { AppStartupBootstrap } from "../startup";
import {
  MessageOutlined,
  MoreOutlined,
  PlusOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import type {
  RtuConnectionProfile,
  SheetId,
  SheetType,
  TcpConnectionProfile,
} from "@mamep2026/domain";
import {
  basicTablesProtocolId,
  declaresScalarType,
  CORE_TABLE_TYPES,
  isCoreSheetType,
  DEFAULT_BOTTOM_PANEL_HEIGHT,
  DEFAULT_SIDEBAR_WIDTH,
  createDefaultRtuProfile,
  defaultConfig,
} from "@mamep2026/domain";
import { formatFloatWords, isFloatType, isUnixTimestampType, formatTimestampWords } from "@mamep2026/data-conversion";
import { ok } from "@mamep2026/domain";
import { mergeThemeConfig } from "@mamep2026/ui-theme";
import { connectionButtonSpec } from "../features/connection/connection-button";
import {
  useIsMobileLayout,
  useLayoutQuery,
  WIDE_LAYOUT_MEDIA_QUERY,
} from "../shared/layout/breakpoints";
import { closeTopOverlay, useOverlayClose } from "../shared/overlay/overlay-close";
import { buildTheme } from "./theme";
import { useAppStore } from "../state/app-store";
import { canDirectConnect, runConnect } from "../features/connection/connection-actions";
import { hasPlatformCapability } from "../host/host-contracts";
import { AppShortcutLayer } from "../shared/keyboard/AppShortcutLayer";
import type { DocumentationContribution } from "../features/help/documentation-markdown";
import { SheetNameEditor } from "../features/sheet/SheetNameEditor";
import { TruncatedText } from "../shared/components/TruncatedText";
import { buildSheetMenuItems } from "../features/sheet/SheetMenu";
import { scheduleAfterInput } from "../features/register-table/editing/defer-user-commit";
import { useOpenedOnce } from "../shared/overlay/opened-once";
import type { FieldPerformanceSettings } from "../features/settings/local-performance-settings";
import {
  loadConnectionSettingsModalModule,
  loadSettingsDrawerModule,
  loadWorkspaceImportModalModule,
  prefetchOverlayModulesAfterIdle,
} from "../shared/overlay/overlay-modules";

/**
 * 代码分割：仅按需打开的弹窗/抽屉使用
 * `React.lazy` 动态 import——antd 重组件与帮助正文等只在首次使用时下载，首个 chunk
 * 显著减小（与 vite.config.ts 的 vendor 分包配合）。
 *
 * 注意：**每个懒组件必须各自包一层 `<Suspense>`**——若共用同一 boundary，任一组件
 * 挂起时会把该 boundary 下的其余兄弟节点一并卸载（弹窗互相消失）。挂载门控见
 * `useOpenedOnce`（首次打开才挂载，此后常驻以保留 antd 关闭动画）。
 *
 * Settings 使用响应式 Modal（`SettingsDrawer`），仍为懒加载 + `useOpenedOnce` 门控，
 * store 字段名（`settingsModalOpen`）保持不变。插件管理位于 Settings 的「Plugins」页签。
 *
 * `ConnectionSettingsModal` 在宿主与工作区就绪后自动打开；插件恢复尚未完成时，
 * 连接动作会被门控。它为首次打开单独懒加载，且不能与其它懒组件共用 Suspense。
 */
const PluginPageHost = lazy(() =>
  import("../features/plugin/PluginPageHost").then((module) => ({
    default: module.PluginPageHost,
  })),
);
const ConnectionSettingsModal = lazy(() =>
  loadConnectionSettingsModalModule().then((m) => ({
    default: memo(m.ConnectionSettingsModal),
  })),
);
const WorkspaceImportModal = lazy(() =>
  loadWorkspaceImportModalModule().then((m) => ({
    default: m.WorkspaceImportModal,
  })),
);
const TraceWindow = lazy(() =>
  import("../features/trace/TraceWindow").then((m) => ({ default: m.TraceWindow })),
);
const SettingsDrawer = lazy(() =>
  loadSettingsDrawerModule().then((m) => ({
    default: m.SettingsDrawer,
  })),
);
const RecoveryBanner = lazy(() =>
  import("./RecoveryBanner").then((m) => ({
    default: m.RecoveryBanner,
  })),
);
const BottomPanel = lazy(() =>
  import("../features/logging/BottomPanel").then((m) => ({
    default: m.BottomPanel,
  })),
);
// 启动即并行请求表格块，但仅在工作区外壳提交后才挂载。这样避免动态 import
// 在首屏后才开始形成网络瀑布，也不把表格及其依赖放入入口 modulepreload。
const registerTableModule = import("../features/register-table/components/RegisterTable");
const RegisterTable = lazy(() =>
  registerTableModule.then((m) => ({ default: m.RegisterTable })),
);

/** 折叠时底部面板仅保留标签栏的高度（px）。 */
const COLLAPSED_BOTTOM_PANEL_HEIGHT = 40;
const OVERLAY_FOCUS_CONFIG = { focusable: { focusTriggerAfterClose: true } };

/**
 * 侧栏下拉菜单对齐：角位对齐默认只翻转（adjustY），弹层比触发点上下空间都高时
 * 不会位移，会直接越出窗口底部，末尾条目无法点击。补 shiftY 让浮层整体回到可视区。
 */
const SIDEBAR_MENU_ALIGN = {
  overflow: { adjustX: true, adjustY: true, shiftY: true },
} as const;

/** Sheet 名重命名入口来源：页签头（tab）或侧边栏（sidebar），决定编辑态落在哪一处。 */
type RenameSource = "tab" | "sidebar";

function TabName({ name }: { name: string }): ReactNode {
  // 长表名省略时保留末尾编号，便于区分同名系列。
  const suffix = name.match(/\s*\d{1,6}$/u)?.[0] ?? "";
  return (
    <>
      <span className="sheet-tab__stem">
        {name.slice(0, name.length - suffix.length)}
      </span>
      {suffix && <span className="sheet-tab__suffix">{suffix}</span>}
    </>
  );
}

/** 简称和被截断的分组标题均可通过悬停或聚焦查看全称。 */
function SidebarGroupTitle({ title, label }: { title: string; label: string }): ReactNode {
  return (
    <Tooltip title={title} trigger={["hover", "focus"]}>
      <span className="sheet-sidebar__group-title" tabIndex={0} aria-label={title}>
        {label}
      </span>
    </Tooltip>
  );
}

export interface MamepAppProps {
  /** 生产组合根启用分阶段首屏；组件测试默认直接渲染完整界面。 */
  deferStartupContent?: boolean;
  /** 浏览器组合根注入的本地性能采样控制；其他平台不传。 */
  performanceSettings?: FieldPerformanceSettings | undefined;
  /** Show development controls independently of sampling state; hidden by default. */
  showPerformanceSettings?: boolean;
  /** Load sampling controls on Settings access only when explicitly visible. */
  requestPerformanceSettings?: (() => void) | undefined;
}

/**
 * 完整界面挂载门：生产组合根先保持轻量骨架，下一帧再把数十个 Store selector、
 * 主题派生和主壳组件作为可中断 transition 挂载。组件测试默认同步渲染。
 */
export function MamepApp(props: MamepAppProps = {}): React.ReactNode {
  const hostStatus = useAppStore((state) => state.hostStatus);
  const deferContent = props.deferStartupContent === true && hostStatus === "ready";
  const staged = useAfterFirstPaint(deferContent);

  if (hostStatus === "assembling" || (deferContent && !staged)) {
    return <AppStartupBootstrap />;
  }
  return <MamepAppContent {...props} deferStartupContent={deferContent} />;
}

function MamepAppContent({
  deferStartupContent = false,
  performanceSettings,
  showPerformanceSettings = false,
  requestPerformanceSettings,
}: MamepAppProps = {}): React.ReactNode {
  const { t, i18n } = useTranslation();
  const host = useAppStore((s) => s.host);
  // Host 装配状态（启动骨架）：宿主实现按运行时平台动态加载期间显示占位。
  const hostStatus = useAppStore((s) => s.hostStatus);
  const toolContributions = usePluginContributions<PageContribution[]>(
    host,
    "pages",
  );
  const toolWindows = useToolWindows();
  const toolWorkspaceId = useAppStore((state) => state.workspace.workspaceId);
  const availableTools = toolContributions.flatMap(({ pluginId, payload }) =>
    payload.map((tool) => ({
      pluginId,
      tool,
      key: toolWindowKey(pluginId, tool.id),
    })),
  );
  const sidebarPages = availableTools.filter(
    (item) => item.tool.placement === "sidebar",
  );
  const instances = toolWindows.open.flatMap((key) => {
    const page = availableTools.find(
      (item) => item.key === key || key.startsWith(item.key + "#"),
    );
    return page ? [{ ...page, key }] : [];
  });
  const toolKeys = JSON.stringify(instances.map((item) => item.key));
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
            if (key.startsWith(toolWindowKey(event.pluginId, "")))
              windows.close(key);
          }
        }
      }),
    [host],
  );
  const activeTool =
    toolWindows.active !== null &&
    instances.some((item) => item.key === toolWindows.active)
      ? toolWindows.active
      : null;
  const toolTitle = (tool: PageContribution) =>
    i18n.language.startsWith("zh")
      ? (tool.title["zh-CN"] ?? tool.title["en-US"])
      : tool.title["en-US"];
  function pageIcon({
    pluginId,
    tool,
  }: {
    pluginId: string;
    tool: PageContribution;
  }) {
    const icon =
      tool.icon &&
      host?.pluginRegistry
        .pageAccess(pluginId)
        ?.resources.find((item) => item.path === tool.icon);
    if (!icon) return <ToolOutlined aria-hidden />;
    const source =
      icon.type === "svg"
        ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(icon.content)
        : "data:image/png;base64," + icon.content;
    return <img alt="" width={16} height={16} src={source} />;
  }
  const toolItems = instances
    .filter((item) => toolWindows.open.includes(item.key))
    .map((item) => ({
      key: item.key,
      label: (
        <span className="sheet-tab__label" title={toolTitle(item.tool)}>
          {pageIcon(item)}
          <TabName name={toolTitle(item.tool)} />
        </span>
      ),
      children:
        host === null ||
        (item.key !== activeTool &&
          item.tool.retention === "dispose-on-hide") ? null : (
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

  // 通信日志/属性/插件面板属于非关键启动工作，等主壳与表格完成首帧后再挂载。
  // 顶栏与侧栏随同一个外壳提交，只等待一次绘制。
  const stagedShellBodyReady = useAfterFirstPaint(hostStatus === "ready");
  const shellBodyReady = !deferStartupContent || stagedShellBodyReady;
  const stagedBottomPanelReady = useAfterFirstPaint(
    hostStatus === "ready" && shellBodyReady,
  );
  const bottomPanelReady = !deferStartupContent || stagedBottomPanelReady;
  // 先提交轻量外壳（Header/侧栏/布局），下一帧再挂载寄存器表。两部分各自成为
  // 独立 React commit，工作区恢复仍只发生一次，不展示默认表或默认行。
  const stagedWorkspaceContentReady = useAfterFirstPaint(
    hostStatus === "ready" && shellBodyReady,
  );
  const workspaceContentReady =
    !deferStartupContent || stagedWorkspaceContentReady;
  const stagedRegisterTableContentReady = useAfterFirstPaint(
    hostStatus === "ready" && workspaceContentReady,
  );
  const registerTableContentReady =
    !deferStartupContent || stagedRegisterTableContentReady;
  useEffect(() => {
    if (hostStatus === "ready") markUiStartup("shell-ready");
  }, [hostStatus]);
  useEffect(() => {
    if (!shellBodyReady) return;
    markUiStartup("header-actions-ready");
    markUiStartup("shell-body-ready");
  }, [shellBodyReady]);
  useEffect(() => {
    if (workspaceContentReady) markUiStartup("workspace-content-ready");
  }, [workspaceContentReady]);
  useEffect(() => {
    if (registerTableContentReady) {
      markUiStartup("register-table-content-ready");
    }
  }, [registerTableContentReady]);
  useEffect(() => {
    if (bottomPanelReady) markUiStartup("bottom-panel-ready");
  }, [bottomPanelReady]);
  // 用户开始操作后，在空闲时段逐项预取交互模块。用户悬停/聚焦入口时会更早
  // 触发同一 import promise；两处不会重复下载，也不会把预取放进首屏关键路径。
  useEffect(() => {
    if (!shellBodyReady) return;
    return prefetchOverlayModulesAfterIdle([
      loadConnectionSettingsModalModule,
      loadSettingsDrawerModule,
      loadWorkspaceImportModalModule,
    ]);
  }, [shellBodyReady]);
  // 工作区加载恢复元数据（恢复提示）：加载后写入，用于主体顶部横幅。
  const workspaceRecovery = useAppStore((s) => s.workspaceRecovery);
  // 仅订阅表元数据（id/name）与从站地址：行数据变化不触发本组件重渲染，
  // 避免单行更新（编辑/WP 轮询）级联重渲染整个应用树（性能优化）。
  // 注意：useShallow 只对“原语值/原语数组”逐项浅比较，因此投影为两个原语数组，
  // 再由 useMemo 派生稳定的 { sheetId, name } 元数据数组。
  const sheetIds = useAppStore(
    useShallow((s) => s.workspace.sheets.map((sh) => sh.sheetId)),
  );
  const sheetNames = useAppStore(
    useShallow((s) => s.workspace.sheets.map((sh) => sh.name)),
  );
  const sheetOpen = useAppStore(
    useShallow((s) => s.workspace.sheets.map((sh) => sh.open)),
  );
  const sheetTypes = useAppStore(
    useShallow((s) => s.workspace.sheets.map((sh) => sh.type)),
  );
  const allSheetMeta = useMemo(
    () =>
      sheetIds.map((sheetId, index) => ({
        sheetId,
        name: sheetNames[index] ?? "",
        open: sheetOpen[index] ?? true,
        // 表类型：侧边栏按协议分组用。
        type: sheetTypes[index] ?? "holding-register",
      })),
    [sheetIds, sheetNames, sheetOpen, sheetTypes],
  );
  // 当前活动表的 Slave Address（每表独立）：切换表/修改当前表值时
  // 同步到 host（会话请求使用当前表的值）。原语订阅不触发级联重渲染。
  const connectionState = useAppStore((s) => s.connectionState);
  const setConnectionState = useAppStore((s) => s.setConnectionState);
  const activeSheetId = useAppStore(
    (s) => s.activeSheetId ?? s.workspace.activeSheetId,
  );
  const setActiveSheetId = useAppStore((s) => s.setActiveSheetId);
  const setConnectionModalOpen = useAppStore((s) => s.setConnectionModalOpen);
  // Header Connect 直连：读存储 profile / 会话内已选串口 / 连接错误（回退弹窗展示）。
  const connectionProfile = useAppStore(
    (s) => s.workspace.connectionProfiles[0],
  );
  const selectedSerialHandle = useAppStore((s) => s.selectedSerialHandle);
  const setConnectError = useAppStore((s) => s.setConnectError);
  const settingsOpen = useAppStore((s) => s.settingsModalOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsModalOpen);
  const openConnectionSettings = (): void => {
    void loadConnectionSettingsModalModule();
    // 表单注册、zod resolver 与 Modal 首次提交放到下一任务；点击事件只登记用户意图。
    scheduleAfterInput(() => setConnectionModalOpen(true));
  };
  const openSettings = (): void => {
    if (showPerformanceSettings) requestPerformanceSettings?.();
    void loadSettingsDrawerModule();
    scheduleAfterInput(() => setSettingsOpen(true));
  };
  const theme = useAppStore((s) => s.theme);
  // 界面语言（持久化在 workspace.preferences.language）：同步到 <html lang>，见下方 effect。
  const language = useAppStore((s) => s.workspace.preferences.language);
  // 所选主题色预设：null=内置 Ant Design 默认蓝；插件色=`<pluginId>:<colorId>`；随工作区持久化。
  const themePrimary = useAppStore((s) => s.themePrimary);
  // 宿主完整主题（VSCode ui-theme 装配）；null=回退 buildTheme 两态。
  const themeConfig = useAppStore((s) => s.themeConfig);
  // 插件主题贡献：此处仅用于解析所选预设（选项列表由 SettingsDrawer
  // 自行读取）；**不再自动应用**（插件层最高优先已移除）。
  const themeContributions = usePluginContributions<ThemeContribution>(
    host,
    "themes",
  );
  // 首帧主色过渡：插件贡献晚于首帧到达，就绪前用启动缓存里上次解析出的色种子，
  // 避免「先默认蓝再变插件色」（解析规则见 resolveThemeColorSeed）。
  // 仅当用户选择插件主题色时，插件就绪才会影响主题解析。默认主题下不订阅
  // `pluginsReady`，避免插件恢复完成时让整个主界面和表格树无意义重渲染。
  const pluginThemeReady = useAppStore(
    (s) => s.themePrimary === null || s.pluginsReady,
  );
  const themeColorSeed = useAppStore((s) => s.themeColorSeed);
  const setThemeColorSeed = useAppStore((s) => s.setThemeColorSeed);
  // 装配链：base = VSCode 完整主题或 buildTheme 两态→
  // 用户所选预设（themePrimary 预设 ID；解析不到且插件已就绪 = 插件禁用/卸载 → 回退默认蓝）merge 覆盖。
  const baseThemeConfig = useMemo(
    () => themeConfig ?? buildTheme(theme === "dark"),
    [theme, themeConfig],
  );
  const selectedThemeColor =
    themePrimary === null
      ? null
      : findThemeColorOption(themeContributions, themePrimary);
  const colorSeed = resolveThemeColorSeed(
    selectedThemeColor?.colorPrimary ?? null,
    {
      themePrimary,
      pluginsReady: pluginThemeReady,
      cachedSeed: themeColorSeed,
    },
  );
  const effectiveThemeConfig = useMemo(
    () =>
      colorSeed === null
        ? baseThemeConfig
        : mergeThemeConfig(baseThemeConfig, themeConfigForColorSeed(colorSeed)),
    [baseThemeConfig, colorSeed],
  );
  // 文档贡献：Help 弹窗渲染插件寄存器手册等。
  // （settings 贡献消费方已随 Settings 抽出到 SettingsDrawer 代码分割。）
  const documentationContributions =
    usePluginContributions<DocumentationContribution>(host, "documentation");
  // 表类型贡献：侧边栏按协议分组，插件组动态加载（插件启用 + 能力矩阵支持）。
  const tableTypeContributions = usePluginContributions<TableTypeContribution>(
    host,
    "tableTypes",
  );
  const sheetGroups = useMemo(() => {
    const supportedProtocols = host?.capabilities.protocolExtensions ?? [];
    const groups: Array<{
      key: string;
      sheetType: SheetType;
      addressLayout?: TableTypeContribution["addressLayout"];
      titleKey: string;
    }> = [
      // 核心组：标准 Modbus 保持寄存器，恒存在。分组标题统一取核心表类型元数据
      // （列语义泛化：不再使用侧边栏专属的 03H/10H 文案键）。
      {
        key: "holding-register",
        sheetType: "holding-register",
        titleKey: "table.tableType.holdingRegister",
      },
    ];
    // Core table IDs select RTU or TCP codecs in the active session.
    // Only show tables declared by the host's protocol capabilities.
    for (const meta of CORE_TABLE_TYPES) {
      if (meta.id === "holding-register") continue;
      const protocol = basicTablesProtocolId(meta.id);
      if (!supportedProtocols.includes(protocol)) continue;
      groups.push({
        key: meta.id,
        sheetType: meta.id,
        titleKey: meta.titleKey,
      });
    }
    for (const contribution of tableTypeContributions) {
      const { id, protocolId, titleKey } = contribution.payload;
      if (!supportedProtocols.includes(protocolId)) continue;
      const sheetType = `${contribution.pluginId}:${id}` as SheetType;
      groups.push({ key: sheetType, sheetType, titleKey, addressLayout: contribution.payload.addressLayout });
    }
    return groups;
  }, [host, tableTypeContributions]);
  const unavailableSheets = useAppStore((s) => s.unavailablePluginSheetIds);
  const sheetMeta = useMemo(() => {
    const available = new Set(sheetGroups.map((group) => group.sheetType));
    return allSheetMeta.filter(
      (sheet) =>
        available.has(sheet.type) && !unavailableSheets.has(sheet.sheetId),
    );
  }, [allSheetMeta, sheetGroups, unavailableSheets]);
  // 当前活动表：仅在「打开」的表中寻找（关闭的表不在页签栏，也不应成为活动表）。
  const currentSheet = useMemo(
    () =>
      sheetMeta.find(
        (sheet) => sheet.sheetId === activeSheetId && sheet.open,
      ) ?? sheetMeta.find((sheet) => sheet.open),
    [sheetMeta, activeSheetId],
  );

  const activeSheetSlaveAddress = useAppStore(
    (s) =>
      s.workspace.sheets.find(
        (sh) => sh.sheetId === currentSheet?.sheetId,
      )?.slaveAddress ?? defaultConfig.registerTable.slaveAddress,
  );
  // 分组折叠状态：受控 openKeys + 记忆用户手动折叠的组。
  // 不用 defaultOpenKeys——插件贡献晚于 Menu 挂载加载时，新组会默认折叠、
  // 用户看不到「67H 组」入口；这里对未手动折叠的组恒展开（新组加入即展开）。
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [groupTables, setGroupTables] = useState(false);
  // 插件区首次单独选择前，沿用原有的侧栏分组设置。
  const [pluginGroupingOverride, setPluginGroupingOverride] =
    useState<boolean | null>(null);
  const groupPluginTables = pluginGroupingOverride ?? groupTables;
  const coreGroups = sheetGroups.filter((group) =>
    isCoreSheetType(group.sheetType),
  );
  const pluginGroups = sheetGroups.filter(
    (group) => !isCoreSheetType(group.sheetType),
  );
  const handleGroupOpenChange = (
    groups: typeof sheetGroups,
    keys: string[],
  ): void => {
    setCollapsedGroups((previous) => {
      const next = new Set(previous);
      for (const group of groups) {
        if (keys.includes(group.key)) next.delete(group.key);
        else next.add(group.key);
      }
      return next;
    });
  };
  const addSheet = useAppStore((s) => s.addSheet);
  const renameSheet = useAppStore((s) => s.renameSheet);
  // Subscribe to ordered window keys. Activation moves a key last; samples keep
  // the order unchanged and do not rerender the window collection.
  const traceWindowKeys = useAppStore(
    useShallow((s) =>
      s.traceWindowOrder.filter((rowId) => s.traceWindows[rowId] !== undefined),
    ),
  );
  const appendTraceSample = useAppStore((s) => s.appendTraceSample);
  const setPanelLayout = useAppStore((s) => s.setPanelLayout);
  const sidebarCollapsed = useAppStore(
    (s) => s.workspace.panelLayout.sidebarCollapsed,
  );
  const sidebarWidth = useAppStore((s) => s.workspace.panelLayout.sidebarWidth);
  const bottomPanelCollapsed = useAppStore(
    (s) => s.workspace.panelLayout.bottomPanelCollapsed,
  );
  const bottomPanelHeight = useAppStore(
    (s) => s.workspace.panelLayout.bottomPanelHeight,
  );
  const closeSheet = useAppStore((s) => s.closeSheet);
  const openSheet = useAppStore((s) => s.openSheet);
  const deleteSheet = useAppStore((s) => s.deleteSheet);
  const duplicateSheet = useAppStore((s) => s.duplicateSheet);
  const moveSheetTo = useAppStore((s) => s.moveSheetTo);
  const pendingDeleteSheetId = useAppStore((s) => s.pendingDeleteSheetId);
  const setPendingDeleteSheetId = useAppStore((s) => s.setPendingDeleteSheetId);
  const pendingBulkClose = useAppStore((s) => s.pendingBulkClose);
  const setPendingBulkClose = useAppStore((s) => s.setPendingBulkClose);
  const deleteConfirmMounted = useOpenedOnce(pendingDeleteSheetId !== null);
  const bulkCloseMounted = useOpenedOnce(pendingBulkClose !== null);
  const closeOtherSheets = useAppStore((s) => s.closeOtherSheets);
  const closeSheetsToLeft = useAppStore((s) => s.closeSheetsToLeft);
  const closeSheetsToRight = useAppStore((s) => s.closeSheetsToRight);
  // 帮助/关于弹窗（PRD §8.3 键盘操作）：入 store 便于快捷键弹窗抑制。
  const setHelpOpen = useAppStore((s) => s.setHelpModalOpen);
  // 懒加载弹窗/抽屉的挂载门控（代码分割）：首次打开才挂载该组件（chunk 按需
  // 下载），此后常驻以保留 antd 关闭动画。弹窗自身的开合仍由其内部读 store 的 open 控制。
  // 连接设置弹窗只在宿主就绪后自动打开，启动阶段不加载表单依赖。
  const connectionModalOpen = useAppStore((s) => s.connectionModalOpen);
  const connectionModalMounted = useOpenedOnce(connectionModalOpen);
  const recoveryBannerOpen =
    workspaceRecovery !== null &&
    workspaceRecovery.recovered &&
    workspaceRecovery.source !== "none";
  const recoveryBannerMounted = useOpenedOnce(recoveryBannerOpen);
  const workspaceImportOpen = useAppStore(
    (s) => s.workspaceImportDraft !== null,
  );
  const workspaceImportMounted = useOpenedOnce(workspaceImportOpen);
  const settingsMounted = useOpenedOnce(settingsOpen);
  // Sheet 名重命名编辑态（组件/UI 层状态，不入全局 store）：页签头与侧边栏各自独立，
  // 互不驱动对方渲染；任一位置开始编辑时取消另一位置的编辑态，保证同一时刻至多一个。
  const [tabRenamingSheetId, setTabRenamingSheetId] = useState<SheetId | null>(
    null,
  );
  const [sidebarRenamingSheetId, setSidebarRenamingSheetId] =
    useState<SheetId | null>(null);
  // 移动布局：< 1024px 时侧栏→左抽屉、底部面板→底部抽屉；
  // 同一阈值也决定顶栏次要操作的收纳（前为 1100px，现统一为 1023px，避免两套阈值打架）。
  const isMobileLayout = useIsMobileLayout();
  const wideLayout = useLayoutQuery(WIDE_LAYOUT_MEDIA_QUERY);
  const expandedSidebarWidth = sidebarWidth || (wideLayout ? 256 : 232);
  // 移动端两个抽屉的开合（会话内状态，不入持久化）：返回键优先关它们（见 overlay-close）。
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  // 移动抽屉在首次打开前不挂载，避免启动时为关闭状态构建两份侧栏/底部面板。
  const mobileSidebarMounted = useOpenedOnce(mobileSidebarOpen);
  const mobilePanelMounted = useOpenedOnce(mobilePanelOpen);
  useOverlayClose(settingsOpen, () => setSettingsOpen(false));
  useOverlayClose(mobileSidebarOpen, () => setMobileSidebarOpen(false));
  useOverlayClose(mobilePanelOpen, () => setMobilePanelOpen(false));
  // Splitter 受控 size 拖拽过程缓冲：onResize 更新本地，onResizeEnd 才持久化到 panelLayout（避免高频写 store）。
  const [dragPanelHeight, setDragPanelHeight] = useState<number | null>(null);
  const [minPanelHeight, setMinPanelHeight] = useState(DEFAULT_BOTTOM_PANEL_HEIGHT);
  // 侧边栏宽度拖拽缓冲：与底部面板同模式，onResize 更新本地、onResizeEnd 才写 store。
  const [dragSidebarWidth, setDragSidebarWidth] = useState<number | null>(null);
  const dragIndex = useRef<number | null>(null);
  const dragGroup = useRef<string | null>(null);
  // 侧边栏分组容器：antd Menu 无法通过 items 配置直接给 <li> 设 draggable，
  // 提交后在真实 DOM 上补齐（多个分组 Menu 统一经容器查找），保证表项可真实拖拽排序。
  const sidebarListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sidebarListRef.current
      ?.querySelectorAll<HTMLLIElement>("li[data-sheet-id]")
      .forEach((el) => {
        // 正在重命名的表项不可拖拽：编辑输入框渲染在该 li 内，若 li 保持 draggable，
        // 用户在输入框上按住+拖动执行文本选择，不触发拖拽表项。
        // 其余表项保持可拖拽排序；本 effect 每次渲染后执行，随 sidebarRenamingSheetId 更新。
        el.draggable = el.dataset.sheetId !== sidebarRenamingSheetId;
      });
  });

  // 连接状态同步。
  useEffect(() => {
    if (host === null || host === undefined) return;
    setConnectionState(host.getConnectionState());
    const unsubscribe = host.subscribeConnectionState((state) =>
      setConnectionState(state),
    );
    return unsubscribe;
  }, [host, setConnectionState]);

  // 活动表 Slave Address / TCP Unit ID -> 会话：切换表/修改当前表值，或连接建立时，
  // 后续请求使用新值（TCP Unit ID 会话内动态修改——连接后按活动表值覆盖
  // profile.unitId 初始值，与「每表独立」语义一致）。
  useEffect(() => {
    if (host === null || host === undefined) return;
    host.setSlaveAddress(activeSheetSlaveAddress);
  }, [host, activeSheetSlaveAddress, connectionState]);

  // 主题同步到 <html data-mamep-theme>：index.css 的 --mamep-* 暗色令牌依赖该属性，
  // 与 antd ConfigProvider 的暗色算法一起切换（组件内不得散落主题判断）。
  useEffect(() => {
    document.documentElement.dataset.mamepTheme = theme;
    document.documentElement.toggleAttribute(
      "data-mamep-default-accent",
      colorSeed === null,
    );
    return () => {
      delete document.documentElement.dataset.mamepTheme;
      document.documentElement.removeAttribute("data-mamep-default-accent");
    };
  }, [theme, colorSeed]);

  // 界面语言同步到 <html lang>（无障碍：屏幕阅读器据此选择发音；同时是「首屏偏好」的可观测
  // 标记——首帧渲染前由组合根 hydrate，见 apps/web/src/bootstrap/boot-preferences.ts）。
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  // 主色种子回写：插件就绪后才把解析结果（或 null）写入 store → 启动缓存持久化，
  // 供下次刷新首帧直接着色。就绪前**不写**，否则会覆盖缓存种子（过渡着色依赖它）；
  // 值未变化则不写（避免 set → 重渲染 → effect 重复触发的循环）。
  useEffect(() => {
    if (!pluginThemeReady) return;
    const resolvedSeed = selectedThemeColor?.colorPrimary ?? null;
    if (resolvedSeed === themeColorSeed) return;
    setThemeColorSeed(resolvedSeed);
  }, [pluginThemeReady, selectedThemeColor, themeColorSeed, setThemeColorSeed]);

  // 主题主色同步到 --mamep-brand-primary / --mamep-focus-ring：
  // 消除 index.css 的第二份硬编码品牌色副本——CSS 变量经 document root 内联覆盖
  // （内联样式优先于 :root / [data-mamep-theme] 规则）；CSS 保留默认值兜底。
  //插件色只提供单一明亮主色（种子），暗色下 antd 算法会派生出不同主色，
  // 这里取「当前模式派生后的真实主色」写入变量，与 antd 实际渲染保持一致
  // （getDesignToken 只读计算，不喂回 ConfigProvider，避免二次派生）。
  useEffect(() => {
    const seed = effectiveThemeConfig?.token?.colorPrimary;
    if (typeof seed !== "string" || seed.length === 0) return;
    const applied = deriveAppliedPrimary(seed, theme === "dark");
    document.documentElement.style.setProperty(
      "--mamep-brand-primary",
      applied,
    );
    document.documentElement.style.setProperty("--mamep-focus-ring", applied);
  }, [effectiveThemeConfig, theme]);

  // 活动表 Address Transform（表级 Address Adjust）→ 会话：
  // 切换表/修改当前表配置时同步（host 端会话经 session-set-address-transform RPC）。
  const activeSheetAddressTransform = useAppStore(
    (s) =>
      s.workspace.sheets.find(
        (sh) => sh.sheetId === currentSheet?.sheetId,
      )?.addressTransform ?? null,
  );
  useEffect(() => {
    if (host === null || host === undefined) return;
    host.setAddressTransform(activeSheetAddressTransform);
  }, [host, activeSheetAddressTransform, connectionState]);

  // 屏幕常亮（KeepAwake）：只要存在持续轮询或追踪就保持屏幕不休眠。
  // 先经能力矩阵门控，再调用生命周期桥；值变化时才调用（幂等）。
  const hasContinuousWork = useAppStore((s) =>
    s.traceWindowOrder.length > 0 || s.workspace.sheets.some((sheet) =>
      sheet.rows.some((row) => row.pollingEnabled),
    ),
  );
  useEffect(() => {
    if (
      host === null ||
      !hasPlatformCapability(host.capabilities, "keepAwake")
    ) {
      return;
    }
    host.setKeepScreenOn?.(hasContinuousWork);
  }, [host, hasContinuousWork]);

  // 硬件返回键（Android）：先关最上层覆盖层（移动端抽屉等，经 overlay-close 栈），
  // 无覆盖层时不消费 → 宿主兜底最小化应用（不退出进程）。
  useEffect(() => {
    if (
      host === null ||
      !hasPlatformCapability(host.capabilities, "hardwareBack")
    ) {
      return;
    }
    const unsubscribe = host.onHardwareBack?.(() => closeTopOverlay()) ?? null;
    return () => {
      unsubscribe?.();
    };
  }, [host]);

  // Trace 采样 -> store。
  useEffect(() => {
    if (host === null || host === undefined) return;
    return host.subscribeTraceSample((sample) => {
      const state = useAppStore.getState();
      const sheet = state.workspace.sheets.find(sh => sh.rows.some(row => row.rowId === sample.key));
      const row = sheet?.rows.find((r) => r.rowId === sample.key);
      if (row === undefined) return;
      if (isUnixTimestampType(row.dataType) && sample.rawValues?.length !== row.registerCount) return;
      const scalar = declaresScalarType(sheet?.addressLayout, row.dataType);
      const compositeText = scalar
        ? ok(state.dataTypeResolver.formatUnits(sample.rawValues ?? [sample.rawValue], row.dataType, sample.address))
        : isUnixTimestampType(row.dataType)
        ? formatTimestampWords(sample.rawValues ?? [])
        : isFloatType(row.dataType)
          ? formatFloatWords(sample.rawValues ?? [], row.dataType)
          : null;
      if (compositeText !== null && !compositeText.ok) return;
      appendTraceSample(row.rowId, {
        ...sample,
        no: sample.sequence,
        ...(scalar && { scalar }),
        value: compositeText?.value ?? state.dataTypeResolver.format(sample.rawValue, row.dataType),
        rawValue: sample.rawValue,
        dataType: row.dataType,
      });
    });
  }, [host, appendTraceSample]);

  const connected = connectionState === "connected";
  // 连接状态规格：视觉只显示状态；action 仅用于可访问名称、标题和展示数据属性。
  const connSpec = connectionButtonSpec(connectionState);
  const connectionStateLabel = t(connSpec.stateLabelKey);
  const headerStateLabel = t(connSpec.stateLabelKey, { context: "topbar" });
  const connectionActionLabel =
    connSpec.action === null ? null : t(connSpec.action.labelKey);
  const connectionControlLabel =
    connectionActionLabel === null
      ? headerStateLabel
      : `${headerStateLabel} · ${connectionActionLabel}`;

  // Android 串口直连与连接设置弹窗使用同一个表协议。
  const directSheetProtocol = protocolForSheetType(
    currentSheet?.type ?? "holding-register",
    tableTypeContributions,
    host?.capabilities.protocolExtensions ?? [],
  );
  // Header 直连防重复触发（发起即置位，落定清位；与连接忙态守卫配合）。
  const directConnectingRef = useRef(false);

  /** Header 直连：与弹窗 onSubmit 同路径执行；失败回退弹窗展示错误（决策 4/5）。 */
  const directConnect = async (
    profile: RtuConnectionProfile | TcpConnectionProfile,
  ): Promise<void> => {
    if (
      host === null ||
      host === undefined ||
      !useAppStore.getState().pluginsReady ||
      directConnectingRef.current
    ) {
      return;
    }
    directConnectingRef.current = true;
    try {
      const result = await runConnect(host, {
        protocol: profile.protocol,
        profile,
        sheetProtocol: directSheetProtocol,
        handle: selectedSerialHandle,
        isMock: host.isMockMode,
      });
      if (!result.ok) {
        setConnectError(
          `${t(result.error.userMessageKey)} (${result.error.technicalMessage})`,
        );
        setConnectionModalOpen(true);
      }
    } finally {
      directConnectingRef.current = false;
    }
  };

  const handleConnectToggle = (): void => {
    if (connected) {
      void host?.disconnect();
      return;
    }
    if (
      host === null ||
      host === undefined ||
      !useAppStore.getState().pluginsReady
    ) {
      return;
    }
    // 忙态（连接中/断开中/选择设备/重连等）不重复发起；failed/interrupted 不守 → 作为重连入口。
    if (
      connectionState === "selecting-device" ||
      connectionState === "connecting" ||
      connectionState === "disconnecting" ||
      connectionState === "reconnecting" ||
      connectionState === "reconnect-waiting"
    ) {
      return;
    }
    const profile = connectionProfile ?? createDefaultRtuProfile();
    // 关键字段已就绪（RTU 已选 Port / TCP 已填 IP）→ 直连；否则回退弹窗引导填写。
    if (canDirectConnect(host, profile, selectedSerialHandle)) {
      void directConnect(profile);
    } else {
      openConnectionSettings();
    }
  };

  const startTabRename = (sheetId: SheetId): void => {
    // 互斥：从页签头开始编辑时取消侧边栏既有编辑态。
    setSidebarRenamingSheetId(null);
    setTabRenamingSheetId(sheetId);
  };
  const startSidebarRename = (sheetId: SheetId): void => {
    // 互斥：从侧边栏开始编辑时取消页签头既有编辑态。
    setTabRenamingSheetId(null);
    setSidebarRenamingSheetId(sheetId);
  };

  const handleRenameSheet = (sheetId: SheetId, source: RenameSource): void => {
    setActiveSheetId(sheetId);
    if (source === "tab") {
      startTabRename(sheetId);
    } else {
      startSidebarRename(sheetId);
    }
  };

  const handleDeleteSheet = (sheetId: SheetId): void => {
    setPendingDeleteSheetId(sheetId);
  };

  const confirmDeleteSheet = (): void => {
    if (pendingDeleteSheetId !== null) {
      deleteSheet(pendingDeleteSheetId);
    }
    setPendingDeleteSheetId(null);
  };

  const handleCloseOthers = (sheetId: SheetId): void => {
    setPendingBulkClose({ kind: "others", sheetId });
  };

  const handleCloseToRight = (sheetId: SheetId): void => {
    setPendingBulkClose({ kind: "right", sheetId });
  };

  const confirmBulkClose = (): void => {
    if (pendingBulkClose !== null) {
      if (pendingBulkClose.kind === "others") {
        closeOtherSheets(pendingBulkClose.sheetId);
      } else if (pendingBulkClose.kind === "left") {
        closeSheetsToLeft(pendingBulkClose.sheetId, sheetMeta.map((sheet) => sheet.sheetId));
      } else {
        closeSheetsToRight(pendingBulkClose.sheetId);
      }
    }
    setPendingBulkClose(null);
  };

  const firstOpenIndex = sheetMeta.findIndex((sheet) => sheet.open);
  const bulkTargetIndex = sheetMeta.findIndex(
    (sheet) => sheet.sheetId === pendingBulkClose?.sheetId,
  );
  const bulkCloseCount =
    pendingBulkClose === null || bulkTargetIndex < 0
      ? 0
      : pendingBulkClose.kind === "left"
        ? sheetMeta.slice(0, bulkTargetIndex).filter((sheet) => sheet.open)
            .length
        : pendingBulkClose.kind === "right"
          ? sheetMeta.length - 1 - bulkTargetIndex
          : sheetMeta.length - 1;
  const closeLabel =
    pendingBulkClose?.kind === "left"
      ? "closeToLeft"
      : pendingBulkClose?.kind === "right"
        ? "closeToRight"
        : "closeOthers";

  const moveVisibleSheet = (id: SheetId, visibleIndex: number) => {
    const target = sheetMeta[visibleIndex];
    if (target)
      moveSheetTo(
        id,
        allSheetMeta.findIndex((sheet) => sheet.sheetId === target.sheetId),
      );
  };
  const sheetMenu = (
    sheetId: SheetId,
    index: number,
    source: RenameSource,
  ): NonNullable<MenuProps["items"]> =>
    buildSheetMenuItems(
      t,
      sheetId,
      index,
      sheetMeta.length,
      {
        onRename: (id) => handleRenameSheet(id, source),
        onDuplicate: (id) => {
          toolWindows.activate(null);
          duplicateSheet(id);
        },
        onCloseOthers: handleCloseOthers,
        onCloseToLeft: (id) =>
          setPendingBulkClose({ kind: "left", sheetId: id }),
        onCloseToRight: handleCloseToRight,
        onMoveUp: (id) => moveVisibleSheet(id, index - 1),
        onMoveDown: (id) => moveVisibleSheet(id, index + 1),
        onDelete: handleDeleteSheet,
      },
      firstOpenIndex >= 0 && firstOpenIndex < index,
    );

  // ---- 侧边栏分组----
  // 两种导航视图共用表项、右键菜单和重命名输入框。
  const sheetMenuItem = (
    sheet: { sheetId: SheetId; name: string; open: boolean },
    index: number,
    groupKey: string,
  ): NonNullable<MenuProps["items"]>[number] => ({
    key: sheet.sheetId,
    "data-sheet-id": sheet.sheetId,
    "data-sheet-index": index,
    "data-sheet-group": groupKey,
    title: sheet.name,
    className:
      activeTool === null && sheet.sheetId === currentSheet?.sheetId
        ? "sheet-item sheet-item--active"
        : sheet.open
          ? "sheet-item"
          : "sheet-item sheet-item--closed",
    label: (
      <Dropdown
        trigger={["contextMenu"]}
        align={SIDEBAR_MENU_ALIGN}
        menu={{
          items: sheetMenu(sheet.sheetId, index, "sidebar"),
        }}
      >
        <span className="sheet-item__label-wrap">
          <SidebarGlyph name="sheet" className="sheet-item__glyph" />
          {sidebarRenamingSheetId === sheet.sheetId ? (
            <SheetNameEditor
              className="sheet-item__input"
              name={sheet.name}
              autoFocus
              onCommit={(name) => {
                renameSheet(sheet.sheetId, name);
                setSidebarRenamingSheetId(null);
              }}
              onCancel={() => setSidebarRenamingSheetId(null)}
            />
          ) : (
            <TruncatedText className="sheet-item__name" text={sheet.name} focusable />
          )}
          <Dropdown
            align={SIDEBAR_MENU_ALIGN}
            menu={{
              items: sheetMenu(sheet.sheetId, index, "sidebar"),
            }}
            trigger={["click"]}
          >
            <Button
              type="text"
              size="small"
              className="sheet-item__more"
              aria-label={t("table.moreActions")}
              icon={<MoreOutlined />}
              onClick={(event) => event.stopPropagation()}
            />
          </Dropdown>
        </span>
      </Dropdown>
    ),
  });

  const createSidebarTable = (group: (typeof sheetGroups)[number]) => {
    toolWindows.activate(null);
    addSheet(group.sheetType, t(group.titleKey, { lng: "en-US" }), group.addressLayout);
    if (isMobileLayout) setMobileSidebarOpen(false);
  };
  // 分组视图沿用按表类型新建及同组拖拽；平铺视图直接列出可用表。
  const makeGroupedMenuItems = (
    groups: typeof sheetGroups,
  ): NonNullable<MenuProps["items"]> =>
    groups.map((group) => {
      const groupSheets = sheetMeta
        .map((sheet, index) => ({ ...sheet, index }))
        .filter((sheet) => sheet.type === group.sheetType);
      const groupTitle = t(group.titleKey);
      return {
        key: group.key,
        label: (
          <span
            className="sheet-sidebar__group-head"
            data-sheet-group={group.key}
          >
            {/* 标题可聚焦：截断时仍可通过悬停、键盘焦点和辅助技术取得完整名称。 */}
            <SidebarGroupTitle
              title={groupTitle}
              label={t(group.titleKey, { context: "sidebar" })}
            />
            <Tooltip title={t("sidebar.newTable")}>
              <Button
                type="text"
                size="small"
                className="sheet-sidebar__group-action"
                // 核心组保持「New Table」（既有 e2e 定位依赖）；
                // 插件组用组标题作 aria-label（语义 = 在该组新建对应类型表）。
                aria-label={
                  group.sheetType === "holding-register"
                    ? t("sidebar.newTable")
                    : t(group.titleKey)
                }
                icon={<PlusOutlined />}
                onClick={(event) => {
                  event.stopPropagation();
                  createSidebarTable(group);
                }}
              />
            </Tooltip>
          </span>
        ),
        children: groupSheets.map((sheet) =>
          sheetMenuItem(sheet, sheet.index, group.key),
        ),
      };
    });

  const createMenu = (
    groups: typeof sheetGroups,
  ): NonNullable<MenuProps["items"]>[number] => ({
    key: "create",
    type: "group",
    label: t("sidebar.newTable"),
    children: groups.map((group) => ({
      key: group.key,
      label: t(group.titleKey, { context: "sidebar" }),
      onClick: () => createSidebarTable(group),
    })),
  });

  const groupingItem = (grouped: boolean, setGrouped: (value: boolean) => void) => ({
    key: "grouping",
    label: t(grouped ? "sidebar.flatList" : "sidebar.groupByType"),
    onClick: () => setGrouped(!grouped),
  });

  const sidebarMounted =
    mobileSidebarMounted ||
    (shellBodyReady && !isMobileLayout && !sidebarCollapsed);
  const tablesSection = sidebarMounted && (
    <div className="sheet-sidebar__section">
      <span className="sheet-sidebar__section-title">
        {t("sidebar.registerTables")}
      </span>
      <Dropdown
        trigger={["click"]}
        align={SIDEBAR_MENU_ALIGN}
        menu={{
          items: [
            groupingItem(groupTables, setGroupTables),
            isMobileLayout
              ? null
              : {
                  key: "resetSidebarWidth",
                  label: t("sidebar.resetWidth"),
                  disabled: sidebarWidth === DEFAULT_SIDEBAR_WIDTH,
                  onClick: () =>
                    setPanelLayout({ sidebarWidth: DEFAULT_SIDEBAR_WIDTH }),
                },
            { type: "divider" },
            createMenu(coreGroups),
          ],
        }}
      >
        <Button
          type="text"
          size="small"
          className="sheet-sidebar__options"
          aria-label={t("sidebar.tableOptions")}
          icon={<MoreOutlined />}
        />
      </Dropdown>
    </div>
  );

  const renderSheetMenu = (groups: typeof sheetGroups, grouped: boolean) => {
    const groupTypes = new Set(groups.map((group) => group.sheetType));
    return (
      <Menu
        className="sheet-sidebar__list sheet-sidebar__menu sheet-sidebar__sidebar-menu"
        mode="inline"
        expandIcon={() => (
          <SidebarGlyph name="right" className="sheet-sidebar__disclosure" />
        )}
        selectable
        selectedKeys={
          activeTool === null && currentSheet !== undefined
            ? [currentSheet.sheetId]
            : []
        }
        openKeys={groups
          .filter((group) => !collapsedGroups.has(group.key))
          .map((group) => group.key)}
        onOpenChange={(keys) => {
          if (grouped) handleGroupOpenChange(groups, keys);
        }}
        onClick={({ key, domEvent }) => {
          // Dropdown 弹层（右键/更多菜单项）在 React 树上是 Menu item 的后代，
          // 点击弹层项会经 React 树冒泡到条目 onClick；但那是菜单动作（如 Duplicate）
          // 而非“切换表”意图，忽略以免把 active 切回源表。
          const target = domEvent.target as HTMLElement;
          if (target.closest(".ant-dropdown") !== null) return;
          // 已关闭的表：先重新打开再激活；已打开的表：仅切换。
          toolWindows.activate(null);
          openSheet(key as SheetId);
          if (isMobileLayout) setMobileSidebarOpen(false);
        }}
        onDragStart={(event) => {
          const li = (event.target as HTMLElement).closest<HTMLLIElement>(
            "li[data-sheet-index]",
          );
          if (li?.dataset.sheetIndex !== undefined) {
            dragIndex.current = Number(li.dataset.sheetIndex);
            dragGroup.current = li.dataset.sheetGroup ?? null;
          }
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const li = (event.target as HTMLElement).closest<HTMLLIElement>(
            "li[data-sheet-index]",
          );
          const fromIndex = dragIndex.current;
          const fromGroup = dragGroup.current;
          dragIndex.current = null;
          dragGroup.current = null;
          if (li?.dataset.sheetIndex === undefined) return;
          if (fromIndex === null) return;
          // 跨组禁拖：源/目标分组不同则忽略。
          if (li.dataset.sheetGroup !== fromGroup) return;
          const toIndex = Number(li.dataset.sheetIndex);
          if (fromIndex === toIndex) return;
          const source = sheetMeta[fromIndex];
          if (source !== undefined) {
            moveVisibleSheet(source.sheetId, toIndex);
          }
        }}
        items={
          grouped
            ? makeGroupedMenuItems(groups)
            : sheetMeta.flatMap((sheet, index) =>
                groupTypes.has(sheet.type)
                  ? [sheetMenuItem(sheet, index, sheet.type)]
                  : [],
              )
        }
      />
    );
  };

  const toolsSection = sidebarMounted &&
    (pluginGroups.length > 0 || sidebarPages.length > 0) && (
      <div className="sheet-sidebar__tool-section">
        <div className="sheet-sidebar__section">
          <span className="sheet-sidebar__section-title">
            {t("sidebar.pluginFeatures")}
          </span>
          {pluginGroups.length > 0 && (
            <Dropdown
              trigger={["click"]}
              align={SIDEBAR_MENU_ALIGN}
              menu={{
                items: [
                  groupingItem(groupPluginTables, setPluginGroupingOverride),
                  { type: "divider" },
                  createMenu(pluginGroups),
                ],
              }}
            >
              <Button
                type="text"
                size="small"
                className="sheet-sidebar__options"
                aria-label={t("sidebar.pluginTableOptions")}
                icon={<MoreOutlined />}
              />
            </Dropdown>
          )}
        </div>
        {pluginGroups.length > 0 &&
          renderSheetMenu(pluginGroups, groupPluginTables)}
        {sidebarPages.length > 0 && (
          <Menu
            mode="inline"
            className="sheet-sidebar__tools sheet-sidebar__menu"
            selectedKeys={
              activeTool === null
                ? []
                : [activeTool.split("#")[0] ?? activeTool]
            }
            items={sidebarPages.map((item) => ({
              key: item.key,
              icon: pageIcon(item),
              label: toolTitle(item.tool),
              title: toolTitle(item.tool),
            }))}
            onClick={({ key }) => {
              setMobileSidebarOpen(false);
              const item = sidebarPages.find((item) => item.key === key);
              if (item) openPluginPage(item.pluginId, item.tool);
            }}
          />
        )}
      </div>
    );

  const sidebarBrand = (
    <div className="sheet-sidebar__head">
      <span className="sheet-sidebar__mark">
        <SidebarGlyph name="wave" />
      </span>
      <div className="sheet-sidebar__wordmark">
        <strong>
          MAMEP <small>2026</small>
        </strong>
        <span>{t("sidebar.workbench")}</span>
      </div>
    </div>
  );
  const liveConnection = connected ? host?.getCommProperties() : undefined;
  const protocol =
    liveConnection?.protocol ?? connectionProfile?.protocol ?? "rtu";
  const configuredTarget =
    connectionProfile?.protocol === "tcp"
      ? `${connectionProfile.host}:${connectionProfile.port}`
      : selectedSerialHandle?.label || connectionProfile?.recentPortHint;
  const portLabel = liveConnection?.portLabel || configuredTarget;
  const deviceName = host?.isMockMode
    ? t("sidebar.mockDevice")
    : portLabel === "USB unknown:unknown"
      ? t("connection.serialDevice")
      : portLabel;
  const target = deviceName || connectionStateLabel;
  const connectionSummary = deviceName
    ? `${deviceName} · ${connectionStateLabel}`
    : connectionStateLabel;
  const sidebarFooter = (
    <div className="sheet-sidebar__footer">
      <div className="sheet-sidebar__section-title">
        {t("sidebar.currentConnection")}
      </div>
      <Tooltip title={connectionSummary}>
        <Button
          className="sheet-sidebar__port"
          type="text"
          aria-label={t("topbar.connectionSettings")}
          aria-description={connectionSummary}
          onClick={() => {
            setMobileSidebarOpen(false);
            openConnectionSettings();
          }}
        >
          <span className="sheet-sidebar__port-icon">
            <SidebarGlyph name="plug" />
          </span>
          <span className="sheet-sidebar__port-label">
            <strong>{target}</strong>
            <small>Modbus {protocol.toUpperCase()}</small>
          </span>
          <SidebarGlyph name="right" className="sheet-sidebar__chevron" />
        </Button>
      </Tooltip>
    </div>
  );

  const sidebarNav = sidebarMounted && (
    <div
      ref={isMobileLayout ? undefined : sidebarListRef}
      className="sheet-sidebar__groups"
    >
      {tablesSection}
      {renderSheetMenu(coreGroups, groupTables)}
      {toolsSection}
    </div>
  );

  const headerSection = t(
    activeTool || (currentSheet && !isCoreSheetType(currentSheet.type))
      ? "sidebar.pluginFeatures"
      : "sidebar.registerTables",
  );
  const header = (
    <Layout.Header className="mamep-header">
      <div className="mamep-header__location">
        <Button
          size="small"
          type="text"
          className={
            isMobileLayout ? "mamep-header__menu" : "sheet-sidebar__collapse"
          }
          aria-label={t(
            isMobileLayout ? "mobile.openTables" : "topbar.toggleSidebar",
          )}
          aria-expanded={isMobileLayout ? mobileSidebarOpen : !sidebarCollapsed}
          title={t(
            isMobileLayout ? "mobile.openTables" : "topbar.toggleSidebar",
          )}
          icon={<SidebarGlyph name="sidebar" />}
          onClick={() =>
            isMobileLayout
              ? setMobileSidebarOpen(true)
              : setPanelLayout({ sidebarCollapsed: !sidebarCollapsed })
          }
        />
        <span className="mamep-header__workspace">
          {t("sidebar.workspace")}
        </span>
        <SidebarGlyph name="right" className="mamep-header__separator" />
        <strong className="mamep-header__page" title={headerSection}>
          {headerSection}
        </strong>
      </div>
      {shellBodyReady && (
        <div className="mamep-header__group">
          <div className="mamep-header__connection">
            <span
              className="mamep-header__device"
              title={deviceName || undefined}
            >
              {deviceName || t("connection.noDeviceSelected")}
            </span>
            <Tooltip title={connectionActionLabel} trigger={["hover", "focus"]}>
              <Button
                size="small"
                className="connection-cluster__button"
                onClick={handleConnectToggle}
                onPointerEnter={() => void loadConnectionSettingsModalModule()}
                onFocus={() => void loadConnectionSettingsModalModule()}
                aria-label={connectionControlLabel}
                aria-disabled={connSpec.action === null}
                data-conn-state={connectionState}
                data-conn-action={connSpec.action?.kind ?? "busy"}
              >
                <span
                  aria-hidden="true"
                  className={`conn-btn__dot${connSpec.pulsing ? " conn-btn__dot--pulse" : ""}`}
                  style={{ color: connSpec.dotColor }}
                />
                <span
                  className="connection-cluster__state"
                  role="status"
                  aria-live="polite"
                >
                  {headerStateLabel}
                </span>
              </Button>
            </Tooltip>
          </div>
          {isMobileLayout && (
            <Tooltip title={t("mobile.openPanel")} trigger={["hover", "focus"]}>
              <Button
                type="text"
                icon={<MessageOutlined />}
                aria-label={t("mobile.openPanel")}
                onClick={() => setMobilePanelOpen(true)}
              />
            </Tooltip>
          )}
          <Tooltip title={t("topbar.settings")} trigger={["hover", "focus"]}>
            <Button
              type="text"
              className="app-settings-button"
              icon={<SettingOutlined />}
              aria-label={t("topbar.settings")}
              onClick={openSettings}
              onPointerEnter={() => void loadSettingsDrawerModule()}
              onFocus={() => void loadSettingsDrawerModule()}
            />
          </Tooltip>
        </div>
      )}
    </Layout.Header>
  );

  return (
    <ConfigProvider
      theme={effectiveThemeConfig}
      drawer={OVERLAY_FOCUS_CONFIG}
      modal={OVERLAY_FOCUS_CONFIG}
    >
      <AntApp>
        <Layout className="workbench-shell">
          {shellBodyReady ? (
            <Splitter
              orientation="horizontal"
              className="mamep-main"
              style={{ flex: 1, minHeight: 0, minWidth: 0 }}
              classNames={{ dragger: "sidebar-panel__resize" }}
              draggerIcon={<span className="sidebar-panel__grip" aria-hidden="true" />}
              onResize={(sizes) => {
                const w = sizes[0];
                if (w !== undefined) setDragSidebarWidth(Math.round(w));
              }}
              onResizeEnd={(sizes) => {
                const w = sizes[0];
                if (w !== undefined) {
                  setPanelLayout({ sidebarWidth: Math.round(w) });
                  setDragSidebarWidth(null);
                }
              }}
            >
              {!isMobileLayout && !sidebarCollapsed && (
                <Splitter.Panel key="sidebar" className="sheet-sidebar ant-layout-sider"
                  size={dragSidebarWidth ?? expandedSidebarWidth} min={120} max="40%">
                  {sidebarBrand}
                  {sidebarNav}
                  {sidebarFooter}
                </Splitter.Panel>
              )}
              <Splitter.Panel key="workspace">
                <div className="mamep-body">
                  {header}
                  {/* 工作区恢复提示：从备份恢复 / 恢复失败重建为空时展示 */}
                  {recoveryBannerMounted && (
                    <Suspense fallback={null}>
                      <RecoveryBanner recovery={workspaceRecovery} />
                    </Suspense>
                  )}
                  <Splitter
                    orientation="vertical"
                    style={{ flex: 1, minHeight: 0 }}
                    classNames={{ dragger: "bottom-panel__resize" }}
                    draggerIcon={<span className="bottom-panel__grip" aria-hidden="true" />}
                    onResize={(sizes) => {
                      const panelSize = sizes[1];
                      if (panelSize !== undefined) {
                        setDragPanelHeight(Math.round(panelSize));
                      }
                    }}
                    onResizeEnd={(sizes) => {
                      const panelSize = sizes[1];
                      if (panelSize !== undefined) {
                        setPanelLayout({
                          bottomPanelHeight: Math.round(panelSize),
                        });
                        setDragPanelHeight(null);
                      }
                    }}
                  >
                    <Splitter.Panel>
                      <div className="register-table-wrap">
                        {(currentSheet !== undefined || toolItems.length > 0) &&
                        workspaceContentReady ? (
                          <Tabs
                            type="editable-card"
                            size="small"
                            className="register-table-tabs"
                            hideAdd
                            activeKey={
                              activeTool ?? currentSheet?.sheetId ?? ""
                            }
                            onChange={(key) => {
                              if (key.startsWith("tool:"))
                                toolWindows.activate(key);
                              else {
                                toolWindows.activate(null);
                                setActiveSheetId(key as SheetId);
                              }
                            }}
                            onEdit={(targetKey) => {
                              // 页签「×」= 非破坏性关闭（表仍保留在侧边栏，可从侧边栏重新打开）。
                              // hideAdd 后不存在 add 动作，此处仅处理 remove。
                              if (typeof targetKey === "string") {
                                if (targetKey.startsWith("tool:"))
                                  toolWindows.close(targetKey);
                                else closeSheet(targetKey as SheetId);
                              }
                            }}
                            items={[
                              ...sheetMeta
                                .map((sheet, index) => ({ sheet, index }))
                                .filter(({ sheet }) => sheet.open)
                                .map(({ sheet, index }) => ({
                                  key: sheet.sheetId,
                                  label: (
                                    <Dropdown
                                      trigger={["contextMenu"]}
                                      menu={{
                                        items: sheetMenu(
                                          sheet.sheetId,
                                          index,
                                          "tab",
                                        ),
                                      }}
                                    >
                                      {tabRenamingSheetId === sheet.sheetId ? (
                                        <SheetNameEditor
                                          className="sheet-tab__input"
                                          name={sheet.name}
                                          autoFocus
                                          onCommit={(name) => {
                                            renameSheet(sheet.sheetId, name);
                                            setTabRenamingSheetId(null);
                                          }}
                                          onCancel={() =>
                                            setTabRenamingSheetId(null)
                                          }
                                        />
                                      ) : (
                                        <span
                                          className="sheet-tab__label"
                                          title={sheet.name}
                                          onDoubleClick={() =>
                                            startTabRename(sheet.sheetId)
                                          }
                                        >
                                          <SidebarGlyph name="sheet" className="sheet-item__glyph" />
                                          <TabName name={sheet.name} />
                                        </span>
                                      )}
                                    </Dropdown>
                                  ),
                                  children: (
                                    <>
                                      {registerTableContentReady &&
                                      activeTool === null ? (
                                        <Suspense
                                          fallback={
                                            <div
                                              className="register-table-startup"
                                              role="status"
                                              aria-label={t("app.loading")}
                                            >
                                              <Typography.Text type="secondary">
                                                {t("app.loading")}
                                              </Typography.Text>
                                            </div>
                                          }
                                        >
                                          <RegisterTable
                                            sheetId={sheet.sheetId}
                                            deferBody={deferStartupContent}
                                          />
                                        </Suspense>
                                      ) : (
                                        <div
                                          className="register-table-startup"
                                          role="status"
                                          aria-label={t("app.loading")}
                                        >
                                          <Typography.Text type="secondary">
                                            {t("app.loading")}
                                          </Typography.Text>
                                        </div>
                                      )}
                                    </>
                                  ),
                                })),
                              ...toolItems,
                            ]}
                          />
                        ) : currentSheet === undefined ? (
                          <div className="register-table-empty">
                            <Empty
                              image={Empty.PRESENTED_IMAGE_SIMPLE}
                              description={t("table.noOpenSheets")}
                            >
                              <Typography.Text type="secondary">
                                {t("table.noOpenSheetsHint")}
                              </Typography.Text>
                            </Empty>
                          </div>
                        ) : (
                          <div
                            className="register-table-startup"
                            role="status"
                            aria-label={t("app.loading")}
                          >
                            <Typography.Text type="secondary">
                              {t("app.loading")}
                            </Typography.Text>
                          </div>
                        )}
                      </div>
                    </Splitter.Panel>
                    {!isMobileLayout && (
                      <Splitter.Panel
                        size={
                          bottomPanelCollapsed
                            ? COLLAPSED_BOTTOM_PANEL_HEIGHT
                            : Math.max(minPanelHeight, dragPanelHeight ?? bottomPanelHeight)
                        }
                        resizable={!bottomPanelCollapsed}
                        {...(bottomPanelCollapsed
                          ? {}
                          : { min: minPanelHeight, max: "60%" })}
                      >
                        {bottomPanelReady && (
                          <Suspense fallback={null}>
                            <BottomPanel onMinHeightChange={setMinPanelHeight} />
                          </Suspense>
                        )}
                      </Splitter.Panel>
                    )}
                  </Splitter>
                </div>
              </Splitter.Panel>
            </Splitter>
          ) : (
            <AppStartupBootstrap />
          )}
        </Layout>

        {connectionModalMounted && (
          <Suspense fallback={null}>
            <ConnectionSettingsModal />
          </Suspense>
        )}
        {workspaceImportMounted && (
          <Suspense fallback={null}>
            <WorkspaceImportModal />
          </Suspense>
        )}

        {/* 移动端抽屉：侧栏表列表 + 底部面板。
            开合为会话内状态（不入持久化）；返回键优先关它们（overlay-close 栈）。 */}
        {mobileSidebarMounted && (
          <Drawer
            placement="left"
            aria-label={t("sidebar.workspace")}
            closable={false}
            rootClassName="sheet-sidebar-drawer"
            open={isMobileLayout && mobileSidebarOpen}
            onClose={() => setMobileSidebarOpen(false)}
            size={240}
            className="mamep-mobile-drawer mamep-mobile-drawer--sidebar"
            styles={{ body: { padding: 0 } }}
          >
            <div className="sheet-sidebar sheet-sidebar--drawer">
              {sidebarBrand}
              {sidebarNav}
              {sidebarFooter}
            </div>
          </Drawer>
        )}
        {mobilePanelMounted && (
          <Drawer
            placement="bottom"
            aria-label={t("mobile.panelTitle")}
            open={isMobileLayout && mobilePanelOpen}
            onClose={() => setMobilePanelOpen(false)}
            size="60vh"
            className="mamep-mobile-drawer mamep-mobile-drawer--panel"
            styles={{ body: { padding: 0 } }}
          >
            {bottomPanelReady && (
              <Suspense fallback={null}>
                <BottomPanel variant="drawer" />
              </Suspense>
            )}
          </Drawer>
        )}
        {traceWindowKeys.map((rowId, windowIndex) => (
          <Suspense key={rowId} fallback={null}>
            <TraceWindow rowId={rowId} windowIndex={windowIndex} />
          </Suspense>
        ))}

        {settingsMounted && (
          <Suspense fallback={null}>
            <SettingsDrawer
              documentationContributions={documentationContributions}
              host={host}
              performanceSettings={performanceSettings}
              showPerformanceSettings={showPerformanceSettings}
            />
          </Suspense>
        )}

        {deleteConfirmMounted && (
          <Modal
            title={t("table.deleteConfirmTitle")}
            open={pendingDeleteSheetId !== null}
            onCancel={() => setPendingDeleteSheetId(null)}
            onOk={confirmDeleteSheet}
            cancelText={t("connection.cancel")}
            okType="default"
            okText={t("table.deleteOk")}
            okButtonProps={{ danger: true }}
          >
            <Typography.Text>
              {t("table.deleteConfirmContent", {
                name:
                  sheetMeta.find(
                    (sheet) => sheet.sheetId === pendingDeleteSheetId,
                  )?.name ?? "",
              })}
            </Typography.Text>
          </Modal>
        )}

        {bulkCloseMounted && (
          <Modal
            title={t(`table.${closeLabel}ConfirmTitle`)}
            open={pendingBulkClose !== null}
            onCancel={() => setPendingBulkClose(null)}
            onOk={confirmBulkClose}
            okText={t("table.closeTabs")}
            cancelText={t("connection.cancel")}
          >
            <Typography.Text>
              {t(`table.${closeLabel}ConfirmContent`, { count: bulkCloseCount })}
            </Typography.Text>
          </Modal>
        )}

        <AppShortcutLayer onOpenHelp={() => setHelpOpen(true)} />
      </AntApp>
    </ConfigProvider>
  );
}
