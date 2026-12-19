import type {
  FieldPerformanceCacheMode,
  FieldPerformanceNetworkProfile,
  FieldPerformanceZoomPercent,
} from "@mamep2026/ui/runtime";
import {
  FIELD_PERFORMANCE_STORAGE_KEY,
  FIELD_PERFORMANCE_STORAGE_VERSION,
} from "./field-performance-config";
import {
  FIELD_PERFORMANCE_MAX_SESSIONS,
  FIELD_PERFORMANCE_MAX_INTERACTIONS,
  type FieldTheme,
  type FieldPerformanceInteraction,
  type FieldPerformanceSession,
  type PersistedFieldPerformanceState,
} from "./field-performance-model";

export function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function nonNegativeInteger(value: unknown): number {
  const number = finiteNumber(value);
  return number === null ? 0 : Math.max(0, Math.floor(number));
}

export function currentTheme(): FieldTheme {
  const theme = document.documentElement.dataset.mamepTheme;
  return theme === "light" || theme === "dark" ? theme : "unknown";
}

export function resolveStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function reportNow(): string {
  return new Date().toISOString();
}

export function appVersion(): string {
  try {
    return __APP_VERSION__;
  } catch {
    return "unknown";
  }
}

export function cloneSession(session: FieldPerformanceSession): FieldPerformanceSession {
  return {
    ...session,
    environment: { ...session.environment },
    context: { ...session.context },
    metrics: { ...session.metrics },
    interactions: session.interactions.map((entry) => ({ ...entry })),
  };
}

/**
 * 从 Event Timing 条目估算 INP：同一 interactionId 取最长事件，再取交互时长的
 * P98（少于 50 个交互等价于最长交互）。不记录事件目标或页面文本。
 */
export function estimateInteractionToNextPaintMs(
  samples: readonly FieldPerformanceInteraction[],
): number | null {
  if (samples.length === 0) return null;
  const byInteraction = new Map<number, number>();
  for (const sample of samples) {
    if (
      !Number.isInteger(sample.interactionId) ||
      sample.interactionId <= 0 ||
      !Number.isFinite(sample.durationMs) ||
      sample.durationMs < 0
    ) {
      continue;
    }
    byInteraction.set(
      sample.interactionId,
      Math.max(byInteraction.get(sample.interactionId) ?? 0, sample.durationMs),
    );
  }
  if (byInteraction.size === 0) return null;
  const durations = [...byInteraction.values()].sort((left, right) => left - right);
  if (durations.length < 50) return durations.at(-1) ?? null;
  const index = Math.min(durations.length - 1, Math.floor(durations.length * 0.98));
  return durations[index] ?? null;
}

export function validCacheMode(value: unknown): value is FieldPerformanceCacheMode {
  return value === "cold" || value === "warm";
}

export function validZoomPercent(value: unknown): value is FieldPerformanceZoomPercent {
  return value === 100 || value === 125 || value === 150;
}

export function validNetworkProfile(value: unknown): value is FieldPerformanceNetworkProfile {
  return (
    value === "local" ||
    value === "wifi" ||
    value === "fast-4g" ||
    value === "slow-4g" ||
    value === "3g"
  );
}

function parseInteraction(value: unknown): FieldPerformanceInteraction | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const interactionId = finiteNumber(row.interactionId);
  const durationMs = finiteNumber(row.durationMs);
  if (
    interactionId === null ||
    !Number.isInteger(interactionId) ||
    interactionId <= 0 ||
    durationMs === null ||
    durationMs < 0
  ) {
    return null;
  }
  return { interactionId, durationMs };
}

function optionalObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseSession(value: unknown): FieldPerformanceSession | null {
  const row = optionalObject(value);
  if (row === null) return null;
  const environment = optionalObject(row.environment);
  const context = optionalObject(row.context);
  const metrics = optionalObject(row.metrics);
  if (
    environment === null ||
    context === null ||
    metrics === null ||
    typeof row.collectedAt !== "string" ||
    typeof row.appVersion !== "string" ||
    !validCacheMode(row.cacheMode) ||
    !validZoomPercent(row.declaredZoomPercent) ||
    !validNetworkProfile(row.networkProfile)
  ) {
    return null;
  }
  const theme = context.theme;
  if (theme !== "light" && theme !== "dark" && theme !== "unknown") return null;
  const userAgent = environment.userAgent;
  const language = environment.language;
  if (typeof userAgent !== "string" || typeof language !== "string") return null;
  const interactionRows = Array.isArray(row.interactions)
    ? row.interactions
        .map(parseInteraction)
        .filter((entry): entry is FieldPerformanceInteraction => entry !== null)
        .slice(0, FIELD_PERFORMANCE_MAX_INTERACTIONS)
    : [];
  return {
    collectedAt: row.collectedAt,
    appVersion: row.appVersion,
    cacheMode: row.cacheMode,
    declaredZoomPercent: row.declaredZoomPercent,
    networkProfile: row.networkProfile,
    environment: {
      userAgent,
      language,
      hardwareConcurrency: finiteNumber(environment.hardwareConcurrency),
      deviceMemoryGb: finiteNumber(environment.deviceMemoryGb),
      viewportWidth: nonNegativeInteger(environment.viewportWidth),
      viewportHeight: nonNegativeInteger(environment.viewportHeight),
      devicePixelRatio: Math.max(0, finiteNumber(environment.devicePixelRatio) ?? 0),
    },
    context: {
      theme,
      activeSheetRows: nonNegativeInteger(context.activeSheetRows),
      totalWorkspaceRows: nonNegativeInteger(context.totalWorkspaceRows),
    },
    metrics: {
      lcpMs: finiteNumber(metrics.lcpMs),
      inpMs: finiteNumber(metrics.inpMs),
      interactionCount: nonNegativeInteger(metrics.interactionCount),
      cls: Math.max(0, finiteNumber(metrics.cls) ?? 0),
      ttfbMs: finiteNumber(metrics.ttfbMs),
      startupInteractiveMs: finiteNumber(metrics.startupInteractiveMs),
      longTaskCount: nonNegativeInteger(metrics.longTaskCount),
      maxLongTaskMs: Math.max(0, finiteNumber(metrics.maxLongTaskMs) ?? 0),
    },
    interactions: interactionRows,
  };
}

/** 解析并校验本地采样状态；任何损坏字段都退回空状态，不阻断应用。 */
export function parsePersistedFieldPerformanceState(
  raw: string | null,
): PersistedFieldPerformanceState | null {
  if (raw === null || raw === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const row = optionalObject(parsed);
  if (
    row === null ||
    row.version !== FIELD_PERFORMANCE_STORAGE_VERSION ||
    typeof row.enabled !== "boolean" ||
    !validCacheMode(row.cacheMode) ||
    !validZoomPercent(row.zoomPercent) ||
    !validNetworkProfile(row.networkProfile)
  ) {
    return null;
  }
  const safeSessions = Array.isArray(row.sessions)
    ? row.sessions
        .map(parseSession)
        .filter((entry): entry is FieldPerformanceSession => entry !== null)
        .slice(0, FIELD_PERFORMANCE_MAX_SESSIONS)
    : [];
  return {
    version: FIELD_PERFORMANCE_STORAGE_VERSION,
    enabled: row.enabled,
    cacheMode: row.cacheMode,
    zoomPercent: row.zoomPercent,
    networkProfile: row.networkProfile,
    sessions: safeSessions,
  };
}

export function readPersistedState(): PersistedFieldPerformanceState | null {
  const storage = resolveStorage();
  if (storage === null) return null;
  try {
    return parsePersistedFieldPerformanceState(storage.getItem(FIELD_PERFORMANCE_STORAGE_KEY));
  } catch {
    return null;
  }
}
