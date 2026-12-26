import type { RequestRoute } from "./request-route";

export interface TraceRead {
  address: number;
  quantity: number;
  rowId: string;
}

export interface TracePlan {
  version: 1;
  taskId: string;
  reads: TraceRead[];
  durationMs?: number | undefined;
  rounds?: number | undefined;
}

export interface TraceBlock extends TraceRead {
  requestId: string;
  words: number[];
  error?: string | undefined;
}

/** One complete sampling round, with missing blocks retained explicitly. */
export interface TraceRound {
  version: 1;
  taskId: string;
  key: string;
  sheetId: string;
  generation: number;
  connectionId: string;
  sequence: number;
  resumed?: boolean | undefined;
  /** A delayed timer reached the time limit before another read could start. */
  expired?: boolean | undefined;
  route: RequestRoute;
  timestamp: number;
  elapsed: number;
  duration: number;
  interval: number;
  blocks: TraceBlock[];
  last: boolean;
}
