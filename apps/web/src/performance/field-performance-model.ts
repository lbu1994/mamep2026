import type {
  FieldPerformanceCacheMode,
  FieldPerformanceNetworkProfile,
  FieldPerformanceZoomPercent,
} from "@mamep2026/ui/runtime";
import { FIELD_PERFORMANCE_STORAGE_VERSION } from "./field-performance-config";

export const FIELD_PERFORMANCE_REPORT_SCHEMA_VERSION = 0;

export const FIELD_PERFORMANCE_MAX_SESSIONS = 40;

export const FIELD_PERFORMANCE_MAX_INTERACTIONS = 250;

export const FIELD_PERFORMANCE_INTERACTIVE_BUDGET_MS = 3_000;

export const FIELD_PERFORMANCE_INP_BUDGET_MS = 200;

export type FieldTheme = "light" | "dark" | "unknown";

export interface FieldPerformanceInteraction {
  interactionId: number;
  durationMs: number;
}

export interface FieldPerformanceSession {
  collectedAt: string;
  appVersion: string;
  cacheMode: FieldPerformanceCacheMode;
  declaredZoomPercent: FieldPerformanceZoomPercent;
  networkProfile: FieldPerformanceNetworkProfile;
  environment: {
    userAgent: string;
    language: string;
    hardwareConcurrency: number | null;
    deviceMemoryGb: number | null;
    viewportWidth: number;
    viewportHeight: number;
    devicePixelRatio: number;
  };
  context: {
    theme: FieldTheme;
    activeSheetRows: number;
    totalWorkspaceRows: number;
  };
  metrics: {
    lcpMs: number | null;
    inpMs: number | null;
    interactionCount: number;
    cls: number;
    ttfbMs: number | null;
    startupInteractiveMs: number | null;
    longTaskCount: number;
    maxLongTaskMs: number;
  };
  interactions: FieldPerformanceInteraction[];
}

export interface FieldPerformanceReport {
  schemaVersion: typeof FIELD_PERFORMANCE_REPORT_SCHEMA_VERSION;
  kind: "mamep-local-web-performance";
  generatedAt: string;
  privacy: {
    anonymous: true;
    uploaded: false;
    containsWorkspaceContent: false;
    containsDeviceMessages: false;
  };
  targets: {
    startupInteractiveMs: number;
    inpMs: number;
  };
  inpMethod: "event-timing-p98-interaction-max";
  sessions: FieldPerformanceSession[];
}

export interface PersistedFieldPerformanceState {
  version: typeof FIELD_PERFORMANCE_STORAGE_VERSION;
  enabled: boolean;
  cacheMode: FieldPerformanceCacheMode;
  zoomPercent: FieldPerformanceZoomPercent;
  networkProfile: FieldPerformanceNetworkProfile;
  sessions: FieldPerformanceSession[];
}

export interface InteractionTimingEntry {
  interactionId?: number;
  duration?: number;
}

export interface LayoutShiftEntry {
  startTime?: number;
  value?: number;
  hadRecentInput?: boolean;
}

export interface LongTaskEntry {
  duration?: number;
}

export interface NavigatorWithDeviceMemory extends Navigator {
  deviceMemory?: number;
}
