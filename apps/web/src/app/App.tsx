import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { AddressTransform, Workspace } from "@mamep2026/domain";
import type { CompatibilityEnv } from "@mamep2026/platform-web";
import { buildPollingTargets } from "@mamep2026/register-table";
import {
  requestProtocolResolver,
  requestRouteForSheet,
  useAppStore,
  type AppHost,
  type FieldPerformanceSettings,
} from "@mamep2026/ui/runtime";
import { AppStartupBootstrap } from "@mamep2026/ui/startup";
import {
  isFieldPerformanceOptInEnabled,
  isFieldPerformanceSettingsVisible,
} from "../performance/field-performance-config";
import { scheduleAfterPaint } from "./main-thread-scheduler";
import { isSimulationPage } from "../platform/simulation-mode";
import { detectAppPlatform } from "../platform/platform-detect";

// 完整界面由入口在 Host/Worker 启动后空闲预取；这里仅保留 lazy 边界，避免完整
// antd 组件树与工作区恢复同时争用主线程，也不进入首屏 modulepreload。
const MamepApp = lazy(() =>
  import("@mamep2026/ui/MamepApp").then((m) => ({ default: m.MamepApp })),
);

function SimulationFailure() {
  const language = useAppStore((s) => s.workspace.preferences.language);
  const detail = useAppStore((s) => s.messages.find((m) => m.messageKey === "messages.hostLoadFailed")?.detail);
  return <main className="simulation-card" role="alert">
    <strong>{language === "zh-CN" ? "无法启动仿真，请检查是否已经打开其他仿真页。" : "Cannot start simulation. Check for another open simulation page."}</strong>
    <p>{detail}</p>
  </main>;
}

const MOCK_FLAG = "mockTransport";
const COMPAT_MISS_FLAG = "compatMiss";

/** 测试门控仅在 dev 与 `--mode e2e` 产物中可用；正式发布模式（production/electron/vscode/android）恒为 false。 */
const TEST_GATES_ENABLED = import.meta.env.DEV || import.meta.env.MODE === "e2e";

if (TEST_GATES_ENABLED) {
  // E2E 钩子：暴露公共 UI store，供需要批量注入状态的用例直接使用（正式产物中被裁剪）。
  void import("@mamep2026/ui/runtime").then(({ useAppStore }) => {
    (window as unknown as { __mamepAppStore?: unknown }).__mamepAppStore =
      useAppStore;
  });
}

function isMockMode(): boolean {
  return (
    TEST_GATES_ENABLED &&
    new URLSearchParams(window.location.search).get(MOCK_FLAG) === "1"
  );
}

/** dev 门控覆盖开关（沿用 ?mockTransport=1 先例）：强制把检测输入置为「无 Web Serial」，
 * 供 e2e 确定性触发浏览器兼容性提示（PRD §8.3 / §15.7）。 */
function isCompatMissMode(): boolean {
  return (
    TEST_GATES_ENABLED &&
    new URLSearchParams(window.location.search).get(COMPAT_MISS_FLAG) === "1"
  );
}

function fieldPerformanceWorkspaceContext(workspace: Workspace): {
  activeSheetRows: number;
  totalWorkspaceRows: number;
} {
  const activeSheet =
    workspace.sheets.find(
      (sheet) => sheet.sheetId === workspace.activeSheetId,
    ) ?? workspace.sheets[0];
  return {
    activeSheetRows: activeSheet?.rows.length ?? 0,
    totalWorkspaceRows: workspace.sheets.reduce(
      (total, sheet) => total + sheet.rows.length,
      0,
    ),
  };
}

/** 生产导入解析器：仅在用户选择文件后加载 Worker 客户端，不进入首屏 chunk。 */
async function parseWorkspaceTextForImport(
  text: string,
  signal: AbortSignal,
): ReturnType<
  typeof import("@mamep2026/platform-web").parseWorkspaceTextOffMainThread
> {
  const { parseWorkspaceTextOffMainThread } =
    await import("@mamep2026/platform-web");
  return parseWorkspaceTextOffMainThread(text, { signal });
}

/**
 * 组合根（装配重构后）。
 *
 * 本文件只做三件事：
 * 1. 计算运行模式（mock / 兼容性覆盖）与共享上下文（注册表，见 `platform-context.ts`）；
 * 2. 首帧后动态加载装配编排（`host-assembly.ts`）与共享上下文；
 * 3. 工作区变更 → 自动保存 / 轮询目标同步。
 *
 * 宿主装配链本身也在首帧后动态加载，避免 AppHost、工作区校验和平台依赖进入
 * `modulepreload`；装配期间 UI 显示启动骨架（`hostStatus`），失败则保持「无 Host」可操作。
 */
export default function App(): React.ReactNode {
  const hostStatus = useAppStore((s) => s.hostStatus);
  const [performanceSettings, setPerformanceSettings] =
    useState<FieldPerformanceSettings | null>(null);
  const [showPerformanceSettings, setShowPerformanceSettings] = useState(false);
  /** 活动 host（工作区变更订阅据其调用 `scheduleSave` / `updatePollingTargets`）。 */
  const hostRef = useRef<AppHost | null>(null);
  /** 本地性能采样按需加载；未加载或非浏览器平台时保持 no-op。 */
  const updateFieldPerformanceRef = useRef<
    (context: { activeSheetRows: number; totalWorkspaceRows: number }) => void
  >(() => undefined);
  /** Load on explicit controls access, or at startup for a saved sampling opt-in. */
  const requestFieldPerformanceRef = useRef<() => void>(() => undefined);
  /**
   * 地址变换解析：跨 effect 共享——装配 effect 建立注册表后写入，工作区
   * 变更订阅（下方 effect）在回调触发时读取；初始 no-op 兜底（装配完成前无可轮询行）。
   */
  const resolveTransformRef = useRef<
    (transformId: string) => AddressTransform | null
  >(() => null);

  // 启动装配（一次）：探测平台 → 按平台加载宿主实现 → 编排启动（见 host-assembly.ts）。
  useEffect(() => {
    const controller = new AbortController();
    let unsubscribePerformance: (() => void) | null = null;
    useAppStore
      .getState()
      .setWorkspaceImportParser(parseWorkspaceTextForImport);
    void (async () => {
      try {
        const bridge = window.mamepHost;
        const platform = detectAppPlatform({
          bridge,
          globalObject: globalThis,
        });
        setShowPerformanceSettings(
          !isSimulationPage() && platform === "browser" &&
            isFieldPerformanceSettingsVisible(window.location.search),
        );
        let performanceImport: Promise<
          typeof import("../performance/field-performance")
        > | null = null;
        let performanceReady = false;
        const ensureFieldPerformanceLoaded = (): void => {
          if (platform !== "browser") return;
          performanceImport ??= import("../performance/field-performance");
          void performanceImport
            .then((performanceModule) => {
              if (controller.signal.aborted || performanceReady) return;
              performanceReady = true;
              performanceModule.initializeFieldPerformanceCapture(true);
              updateFieldPerformanceRef.current =
                performanceModule.updateFieldPerformanceWorkspace;
              updateFieldPerformanceRef.current(
                fieldPerformanceWorkspaceContext(
                  useAppStore.getState().workspace,
                ),
              );
              unsubscribePerformance =
                performanceModule.subscribeFieldPerformanceSettings(() => {
                  setPerformanceSettings(
                    performanceModule.getFieldPerformanceSettings(),
                  );
                });
              setPerformanceSettings(
                performanceModule.getFieldPerformanceSettings(),
              );
            })
            .catch(() => {
              performanceImport = null;
            });
        };
        requestFieldPerformanceRef.current = ensureFieldPerformanceLoaded;
        if (!isSimulationPage() && isFieldPerformanceOptInEnabled()) ensureFieldPerformanceLoaded();
        const [
          { startAppHost },
          { createPlatformHostContext },
          { createStoreSinks },
        ] = await Promise.all([
          import("../platform/host-assembly"),
          import("../platform/platform-context"),
          import("./store-sinks"),
        ]);
        if (controller.signal.aborted) return;
        const serial = isSimulationPage() ? undefined : navigator.serial;
        // 浏览器兼容性检测输入（PRD §8.3 / §15.7）：默认真实环境；?compatMiss=1 强制缺失（dev）。
        const compatibilityEnv: CompatibilityEnv = isCompatMissMode()
          ? { serial: undefined, isSecureContext: true }
          : { serial, isSecureContext: window.isSecureContext === true };
        const context = createPlatformHostContext({
          mockTransport: isMockMode(),
          compatibilityEnv,
        });
        resolveTransformRef.current = context.resolveAddressTransform;
        await startAppHost(
          {
            platform,
            context,
            bridge,
            sinks: createStoreSinks({
              setActiveHost: (host) => {
                hostRef.current = host;
              },
            }),
          },
          controller.signal,
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        useAppStore.getState().setHostStatus("failed");
        useAppStore.getState().appendMessage({
          timestamp: Date.now(),
          level: "error",
          messageKey: "messages.hostLoadFailed",
          params: {
            detail: error instanceof Error ? error.message : String(error),
          },
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    return () => {
      // 取消装配 / 释放宿主：abort 触发 host-assembly 的退订与 dispose（StrictMode 双挂载下
      // 保证旧 host 不再接收事件——通信日志重复投递的回归防护）。
      controller.abort();
      unsubscribePerformance?.();
      updateFieldPerformanceRef.current = () => undefined;
      requestFieldPerformanceRef.current = () => undefined;
      hostRef.current = null;
      const store = useAppStore.getState();
      if (store.workspaceImportParser === parseWorkspaceTextForImport) {
        store.setWorkspaceImportParser(null);
      }
    };
  }, []);

  // 工作区变更 -> 自动保存；WP 轮询目标同步（Address Adjust 应用于轮询地址）。
  // 用 store 命令式订阅代替 React 选择器 + useEffect：行数据更新（编辑/WP 轮询）
  // 不再触发 App 与 <MamepApp/> 的级联重渲染（性能优化）；仅 workspace 引用变化时执行副作用。
  useEffect(() => {
    let cancelPollingSync: (() => void) | null = null;
    const schedulePollingSync = (): void => {
      cancelPollingSync?.();
      cancelPollingSync = scheduleAfterPaint(() => {
        cancelPollingSync = null;
        const host = hostRef.current;
        if (host === null) return;
        const state = useAppStore.getState();
        if (!state.loaded || !state.pluginsReady) return;
        // 应用层纯函数构建轮询目标（含表级地址变换偏移与地址 0 跳过按 sheet；
        // 插件外部化：变换经插件注册表解析）。等插件恢复完成后才首次装配，
        // 确保 codec/地址变换贡献不会在启动阶段缺失。
        host.updatePollingTargets(
          buildPollingTargets(
            state.workspace.sheets.filter(
              (sheet) => !state.unavailablePluginSheetIds.has(sheet.sheetId),
            ),
            {
              dataTypeResolver: state.dataTypeResolver,
              resolveAddressTransform: resolveTransformRef.current,
              resolveProtocol: requestProtocolResolver(host),
              resolveRoute: (sheet) => requestRouteForSheet(host, sheet),
            },
          ),
        );
      });
    };

    const unsubscribe = useAppStore.subscribe((state, prevState) => {
      const host = hostRef.current;
      if (host === null) return;
      const workspaceChanged = state.workspace !== prevState.workspace;
      const loadCompleted = state.loaded && !prevState.loaded;
      const pluginsBecameReady = state.pluginsReady && !prevState.pluginsReady;

      if (workspaceChanged) {
        updateFieldPerformanceRef.current(
          fieldPerformanceWorkspaceContext(state.workspace),
        );
      }
      if (state.loaded && (workspaceChanged || loadCompleted)) {
        // Persist the initial workspace and later edits, including deletion of the last table.
        host.scheduleSave(state.workspace);
      }
      if (
        state.loaded &&
        state.pluginsReady &&
        (workspaceChanged ||
          pluginsBecameReady ||
          state.unavailablePluginSheetIds !==
            prevState.unavailablePluginSheetIds ||
          state.dataTypeResolver !== prevState.dataTypeResolver)
      ) {
        schedulePollingSync();
      }
    });
    updateFieldPerformanceRef.current(
      fieldPerformanceWorkspaceContext(useAppStore.getState().workspace),
    );

    return () => {
      unsubscribe();
      cancelPollingSync?.();
    };
  }, []);

  if (hostStatus === "assembling") return <AppStartupBootstrap />;
  if (hostStatus === "failed" && isSimulationPage()) return <SimulationFailure />;

  return (
    <Suspense fallback={<AppStartupBootstrap />}>
      <MamepApp
        deferStartupContent
        performanceSettings={performanceSettings ?? undefined}
        showPerformanceSettings={showPerformanceSettings}
        requestPerformanceSettings={
          showPerformanceSettings
            ? () => requestFieldPerformanceRef.current()
            : undefined
        }
      />
    </Suspense>
  );
}
