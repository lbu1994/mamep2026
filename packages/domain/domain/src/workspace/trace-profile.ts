import type { DeviceOrder } from "../device-description/model";

export interface TraceChannelProfile {
  id: string;
  rowId: string;
  address: number;
  quantity: number;
  name: string;
  type: string;
  unit: string;
  order?: DeviceOrder | undefined;
  scalar: boolean;
  color: number;
  enabled: boolean;
  visible: boolean;
  group: number;
  scale: number;
  offset: number;
  digits: number;
  stroke?: number | undefined;
  axisId?: number | undefined;
}
export interface TracePlot {
  id: number;
  name: string;
  left: string[];
  right: string[];
  collapsed: boolean;
}

export interface TraceScale {
  group: number;
  id: number;
  side: "left" | "right";
  lower: number | null;
  upper: number | null;
}
export const traceOperators = [
  "gt",
  "gte",
  "lt",
  "lte",
  "eq",
  "ne",
  "inside",
  "outside",
  "missing",
  "rise",
  "fall",
  "cross",
  "enter",
  "exit",
] as const;
export type TraceComparison = (typeof traceOperators)[number];

export interface TraceRule {
  channel: string;
  op: TraceComparison;
  low: number;
  high: number;
}
export interface TraceTrigger {
  mode: "once" | "repeat";
  logic: "all" | "any";
  rules: TraceRule[];
  hysteresis: number;
  holdoff: number;
  sustain: number;
  unit: "points" | "ms";
  range: "points" | "ms" | "percent";
  before: number;
  after: number;
}
export interface TraceProfile {
  trigger?: TraceTrigger | undefined;
  id: string;
  number: number;
  name: string;
  open: boolean;
  channels: TraceChannelProfile[];
  config: { interval: number; limit: number; unit: "points" | "seconds"; mode: "continuous" | "single" };
  mode: "data" | "wave" | "split";
  format: "value" | "raw" | "both";
  axis: "elapsed" | "timestamp" | "no";
  side: boolean | null;
  split: number;
  width: number;
  box?: { x: number; y: number; width: number; height: number; max: boolean } | undefined;
  plots?: TracePlot[] | undefined;
  scales: TraceScale[];
  heights?: Record<string, number> | undefined;
  columns: ("elapsed" | "timestamp" | "interval" | "duration" | "status")[];
  columnWidths: Record<string, number>;
  analysis: "measure" | "stats" | null;
  scope: "all" | "visible" | "cursors";
  recording?:
    | {
        format: "csv" | "mtrace";
        split: "size" | "time" | "none";
        mb: number;
        minutes: number;
        limit: number;
        global: number;
        free: number;
        policy: "memory" | "stop" | "cycle";
        reuse: boolean;
      }
    | undefined;
  waitSeconds: number;
  log: "all" | "errors" | "off";
}
