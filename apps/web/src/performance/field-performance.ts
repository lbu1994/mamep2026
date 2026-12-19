/**
 * 浏览器本地 Web 性能采样（默认关闭、零上传）。
 *
 * 仅记录性能时序、浏览器能力、视口和工作区“行数”；不读取或保存行内容、地址、
 * 设备报文、插件数据或用户标识。数据只写当前 origin 的 localStorage，并由用户在
 * Settings 中主动导出 JSON。
 *
 * 启动阶段由 App 建立平台判定后初始化，以便只在浏览器运行时启用。若用户已在上一次
 * 加载中打开采样，初始化会使用 `buffered: true` 补收当前导航已经发生的 LCP / Event
 * Timing 条目；页面中途首次打开采样则不回看此前的交互。
 */
import type {
  FieldPerformanceCacheMode,
  FieldPerformanceNetworkProfile,
  FieldPerformanceSettings,
  FieldPerformanceZoomPercent,
} from "@mamep2026/ui/runtime";
import {
  FIELD_PERFORMANCE_STORAGE_KEY,
  FIELD_PERFORMANCE_STORAGE_VERSION,
} from "./field-performance-config";
import {
  FIELD_PERFORMANCE_REPORT_SCHEMA_VERSION,
  FIELD_PERFORMANCE_MAX_SESSIONS,
  FIELD_PERFORMANCE_MAX_INTERACTIONS,
  FIELD_PERFORMANCE_INTERACTIVE_BUDGET_MS,
  FIELD_PERFORMANCE_INP_BUDGET_MS,
  type FieldPerformanceSession,
  type FieldPerformanceReport,
  type PersistedFieldPerformanceState,
  type InteractionTimingEntry,
  type LayoutShiftEntry,
  type LongTaskEntry,
  type NavigatorWithDeviceMemory,
} from "./field-performance-model";
import {
  finiteNumber,
  nonNegativeInteger,
  currentTheme,
  resolveStorage,
  reportNow,
  appVersion,
  cloneSession,
  estimateInteractionToNextPaintMs,
  validCacheMode,
  validZoomPercent,
  validNetworkProfile,
  readPersistedState,
} from "./field-performance-storage";
export {
  FIELD_PERFORMANCE_REPORT_SCHEMA_VERSION,
  FIELD_PERFORMANCE_MAX_SESSIONS,
  FIELD_PERFORMANCE_MAX_INTERACTIONS,
  FIELD_PERFORMANCE_INTERACTIVE_BUDGET_MS,
  FIELD_PERFORMANCE_INP_BUDGET_MS,
  type FieldPerformanceInteraction,
  type FieldPerformanceSession,
  type FieldPerformanceReport,
} from "./field-performance-model";
export {
  estimateInteractionToNextPaintMs,
  parsePersistedFieldPerformanceState,
} from "./field-performance-storage";

export {
  FIELD_PERFORMANCE_STORAGE_KEY,
  FIELD_PERFORMANCE_STORAGE_VERSION,
} from "./field-performance-config";

const listeners = new Set<() => void>();

const observers: PerformanceObserver[] = [];

let initialized = false;

let supported = false;

let enabled = false;

let cacheMode: FieldPerformanceCacheMode = "cold";

let zoomPercent: FieldPerformanceZoomPercent = 100;

let networkProfile: FieldPerformanceNetworkProfile = "local";

let sessions: FieldPerformanceSession[] = [];

let snapshot: FieldPerformanceSettings | null = null;

let current: FieldPerformanceSession | null = null;

let currentInteractionDurations = new Map<number, number>();

let currentPersistedIndex = -1;

let persistTimer: ReturnType<typeof setTimeout> | null = null;

let clsValue = 0;

let clsWindowValue = 0;

let clsWindowStart = 0;

let clsLastEntry = 0;

let longTaskCount = 0;

let maxLongTaskMs = 0;

let workspaceContext = {
  activeSheetRows: 0,
  totalWorkspaceRows: 0,
};

function persistState(): void {
  const storage = resolveStorage();
  if (storage === null) return;
  const payload: PersistedFieldPerformanceState = {
    version: FIELD_PERFORMANCE_STORAGE_VERSION,
    enabled,
    cacheMode,
    zoomPercent,
    networkProfile,
    sessions: sessions.slice(0, FIELD_PERFORMANCE_MAX_SESSIONS),
  };
  try {
    storage.setItem(FIELD_PERFORMANCE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // 隐私模式、配额或策略禁用时保持内存采集，不阻断应用。
  }
}

function notify(): void {
  for (const listener of listeners) listener();
}

function updateSnapshot(): void {
  snapshot = supported
    ? {
        enabled,
        cacheMode,
        zoomPercent,
        networkProfile,
        sessionCount: sessions.length,
        setEnabled,
        setCacheMode,
        setZoomPercent,
        setNetworkProfile,
        exportReport,
        clearSessions,
      }
    : null;
  notify();
}

function updateLayoutShift(entry: LayoutShiftEntry): void {
  if (entry.hadRecentInput === true) return;
  const value = finiteNumber(entry.value);
  const start = finiteNumber(entry.startTime);
  if (value === null || start === null || value <= 0) return;
  if (clsWindowValue === 0 || start - clsLastEntry > 1_000 || start - clsWindowStart > 5_000) {
    clsWindowValue = value;
    clsWindowStart = start;
  } else {
    clsWindowValue += value;
  }
  clsLastEntry = start;
  clsValue = Math.max(clsValue, clsWindowValue);
}

function schedulePersist(): void {
  if (persistTimer !== null) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    checkpointCurrentSession();
  }, 750);
}

function observe(
  type: string,
  buffered: boolean,
  onEntry: (entry: PerformanceEntry) => void,
  durationThreshold?: number,
): void {
  if (
    !Array.isArray(PerformanceObserver.supportedEntryTypes) ||
    !PerformanceObserver.supportedEntryTypes.includes(type)
  ) {
    return;
  }
  try {
    const observer = new PerformanceObserver((list) => {
      if (!enabled || current === null) return;
      for (const entry of list.getEntries()) onEntry(entry);
      schedulePersist();
    });
    observer.observe(
      durationThreshold === undefined
        ? { type, buffered }
        : ({
            type,
            buffered,
            durationThreshold,
          } as PerformanceObserverInit & { durationThreshold: number }),
    );
    observers.push(observer);
  } catch {
    // 个别浏览器声明支持但拒绝某个选项时，其余指标继续采集。
  }
}

function collectInteraction(entry: PerformanceEntry): void {
  const timing = entry as PerformanceEntry & InteractionTimingEntry;
  const interactionId = finiteNumber(timing.interactionId);
  const duration = finiteNumber(timing.duration);
  if (
    interactionId === null ||
    !Number.isInteger(interactionId) ||
    interactionId <= 0 ||
    duration === null ||
    duration < 0 ||
    (!currentInteractionDurations.has(interactionId) &&
      currentInteractionDurations.size >= FIELD_PERFORMANCE_MAX_INTERACTIONS)
  ) {
    return;
  }
  currentInteractionDurations.set(
    interactionId,
    Math.max(currentInteractionDurations.get(interactionId) ?? 0, duration),
  );
}

function markStartupInteractive(): void {
  if (current === null) return;
  const mark = performance.getEntriesByName("mamep:startup:interactive", "mark")[0];
  if (mark !== undefined) {
    current.metrics.startupInteractiveMs = mark.startTime;
  }
}

function refreshCurrentMetrics(): void {
  if (current === null) return;
  markStartupInteractive();
  const navigation = performance.getEntriesByType("navigation")[0] as
    PerformanceNavigationTiming | undefined;
  current.metrics.ttfbMs =
    navigation !== undefined && navigation.responseStart > 0 ? navigation.responseStart : null;
  const interactions = [...currentInteractionDurations.entries()].map(
    ([interactionId, durationMs]) => ({ interactionId, durationMs }),
  );
  current.interactions = interactions.slice(0, FIELD_PERFORMANCE_MAX_INTERACTIONS);
  current.metrics.interactionCount = currentInteractionDurations.size;
  current.metrics.inpMs = estimateInteractionToNextPaintMs(interactions);
  current.metrics.cls = clsValue;
  current.metrics.longTaskCount = longTaskCount;
  current.metrics.maxLongTaskMs = maxLongTaskMs;
  current.metrics.lcpMs = current.metrics.lcpMs ?? null;
  current.cacheMode = cacheMode;
  current.declaredZoomPercent = zoomPercent;
  current.networkProfile = networkProfile;
  current.context = {
    theme: currentTheme(),
    activeSheetRows: workspaceContext.activeSheetRows,
    totalWorkspaceRows: workspaceContext.totalWorkspaceRows,
  };
  const nav = navigator as NavigatorWithDeviceMemory;
  current.environment = {
    userAgent: navigator.userAgent,
    language: navigator.language,
    hardwareConcurrency:
      Number.isFinite(navigator.hardwareConcurrency) && navigator.hardwareConcurrency > 0
        ? navigator.hardwareConcurrency
        : null,
    deviceMemoryGb: finiteNumber(nav.deviceMemory),
    viewportWidth: Math.max(0, Math.floor(window.innerWidth)),
    viewportHeight: Math.max(0, Math.floor(window.innerHeight)),
    devicePixelRatio: window.devicePixelRatio,
  };
}

function checkpointCurrentSession(): void {
  if (current === null) return;
  refreshCurrentMetrics();
  const next = cloneSession(current);
  if (currentPersistedIndex < 0) {
    sessions.unshift(next);
    currentPersistedIndex = 0;
  } else {
    sessions[currentPersistedIndex] = next;
  }
  sessions = sessions.slice(0, FIELD_PERFORMANCE_MAX_SESSIONS);
  persistState();
  updateSnapshot();
}

function stopCapture(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  checkpointCurrentSession();
  for (const observer of observers.splice(0)) observer.disconnect();
  current = null;
  currentInteractionDurations = new Map();
  currentPersistedIndex = -1;
  clsValue = 0;
  clsWindowValue = 0;
  clsWindowStart = 0;
  clsLastEntry = 0;
  longTaskCount = 0;
  maxLongTaskMs = 0;
}

function startCapture(buffered: boolean): void {
  if (!supported || !enabled || current !== null) return;
  const nav = navigator as NavigatorWithDeviceMemory;
  current = {
    collectedAt: reportNow(),
    appVersion: appVersion(),
    cacheMode,
    declaredZoomPercent: zoomPercent,
    networkProfile,
    environment: {
      userAgent: navigator.userAgent,
      language: navigator.language,
      hardwareConcurrency:
        Number.isFinite(navigator.hardwareConcurrency) && navigator.hardwareConcurrency > 0
          ? navigator.hardwareConcurrency
          : null,
      deviceMemoryGb: finiteNumber(nav.deviceMemory),
      viewportWidth: Math.max(0, Math.floor(window.innerWidth)),
      viewportHeight: Math.max(0, Math.floor(window.innerHeight)),
      devicePixelRatio: window.devicePixelRatio,
    },
    context: {
      theme: currentTheme(),
      activeSheetRows: workspaceContext.activeSheetRows,
      totalWorkspaceRows: workspaceContext.totalWorkspaceRows,
    },
    metrics: {
      lcpMs: null,
      inpMs: null,
      interactionCount: 0,
      cls: 0,
      ttfbMs: null,
      startupInteractiveMs: null,
      longTaskCount: 0,
      maxLongTaskMs: 0,
    },
    interactions: [],
  };
  currentInteractionDurations = new Map();
  currentPersistedIndex = -1;
  observe("largest-contentful-paint", buffered, (entry) => {
    const value = finiteNumber(entry.startTime);
    if (current !== null && value !== null) current.metrics.lcpMs = value;
  });
  observe("event", buffered, (entry) => collectInteraction(entry), 16);
  observe("layout-shift", buffered, (entry) =>
    updateLayoutShift(entry as PerformanceEntry & LayoutShiftEntry),
  );
  observe("longtask", buffered, (entry) => {
    const duration = finiteNumber((entry as PerformanceEntry & LongTaskEntry).duration);
    if (duration === null) return;
    longTaskCount += 1;
    maxLongTaskMs = Math.max(maxLongTaskMs, duration);
  });
  refreshCurrentMetrics();
}

/** App 完成平台判定后调用一次；仅 browser 平台开放本地采样。 */
export function initializeFieldPerformanceCapture(isBrowser: boolean): void {
  if (initialized) return;
  initialized = true;
  supported = isBrowser;
  if (!supported) {
    updateSnapshot();
    return;
  }
  const state = readPersistedState();
  if (state !== null) {
    enabled = state.enabled;
    cacheMode = state.cacheMode;
    zoomPercent = state.zoomPercent;
    networkProfile = state.networkProfile;
    sessions = state.sessions;
  }
  updateSnapshot();
  if (enabled) startCapture(true);
}

/** 仅更新聚合行数，不接触工作区内容；由组合根订阅 Store 时调用。 */
export function updateFieldPerformanceWorkspace(context: {
  activeSheetRows: number;
  totalWorkspaceRows: number;
}): void {
  workspaceContext = {
    activeSheetRows: nonNegativeInteger(context.activeSheetRows),
    totalWorkspaceRows: nonNegativeInteger(context.totalWorkspaceRows),
  };
  if (current !== null) schedulePersist();
}

/** 生成带版本和隐私声明的报告；纯数据，不触发下载。 */
export function buildFieldPerformanceReport(
  inputSessions: readonly FieldPerformanceSession[],
  generatedAt = reportNow(),
): FieldPerformanceReport {
  return {
    schemaVersion: FIELD_PERFORMANCE_REPORT_SCHEMA_VERSION,
    kind: "mamep-local-web-performance",
    generatedAt,
    privacy: {
      anonymous: true,
      uploaded: false,
      containsWorkspaceContent: false,
      containsDeviceMessages: false,
    },
    targets: {
      startupInteractiveMs: FIELD_PERFORMANCE_INTERACTIVE_BUDGET_MS,
      inpMs: FIELD_PERFORMANCE_INP_BUDGET_MS,
    },
    inpMethod: "event-timing-p98-interaction-max",
    sessions: inputSessions.map(cloneSession),
  };
}

function setEnabled(nextEnabled: boolean): void {
  if (!supported || enabled === nextEnabled) return;
  enabled = nextEnabled;
  if (enabled) {
    startCapture(false);
  } else {
    stopCapture();
  }
  persistState();
  updateSnapshot();
}

function setCacheMode(nextMode: FieldPerformanceCacheMode): void {
  if (!validCacheMode(nextMode) || cacheMode === nextMode) return;
  cacheMode = nextMode;
  persistState();
  updateSnapshot();
}

function setZoomPercent(nextZoom: FieldPerformanceZoomPercent): void {
  if (!validZoomPercent(nextZoom) || zoomPercent === nextZoom) return;
  zoomPercent = nextZoom;
  persistState();
  updateSnapshot();
}

function setNetworkProfile(nextProfile: FieldPerformanceNetworkProfile): void {
  if (!validNetworkProfile(nextProfile) || networkProfile === nextProfile) {
    return;
  }
  networkProfile = nextProfile;
  persistState();
  updateSnapshot();
}

function clearSessions(): void {
  sessions = [];
  currentPersistedIndex = -1;
  persistState();
  updateSnapshot();
  if (enabled) {
    const wasCapturing = current !== null;
    for (const observer of observers.splice(0)) observer.disconnect();
    current = null;
    currentInteractionDurations = new Map();
    clsValue = 0;
    clsWindowValue = 0;
    clsWindowStart = 0;
    clsLastEntry = 0;
    longTaskCount = 0;
    maxLongTaskMs = 0;
    if (wasCapturing) startCapture(false);
  }
}

function exportReport(): void {
  if (current !== null) checkpointCurrentSession();
  const report = buildFieldPerformanceReport(sessions);
  const timestamp = report.generatedAt.replace(/[^0-9]/g, "");
  const blob = new Blob([`${JSON.stringify(report, null, 2)}\n`], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `mamep-web-performance-${timestamp}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function subscribeFieldPerformanceSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getFieldPerformanceSettings(): FieldPerformanceSettings | null {
  return snapshot;
}

function checkpointOnHide(): void {
  if (document.visibilityState === "hidden") checkpointCurrentSession();
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", checkpointOnHide);
}
