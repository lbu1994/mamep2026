import { z } from "zod";
const positive = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const base = { version: z.literal(1), key: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/) };
export const traceCommand = z.discriminatedUnion("op", [
  z
    .object({
      ...base,
      op: z.literal("open"),
      label: z.string().max(160),
      format: z.enum(["csv", "mtrace"]),
      taskBytes: positive,
      globalBytes: positive,
      freeBytes: positive,
      cycle: z.boolean(),
      reuse: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...base,
      op: z.literal("append"),
      eventFile: z
        .string()
        .regex(/^[\p{L}\p{N}_-]{1,80}_\d{8}_\d{6}_\d{3}_T\d{4,12}$/u)
        .optional(),
      eventEnd: z.boolean().optional(),
      seq: positive,
      segment: positive,
      parts: z
        .array(
          z
            .object({
              suffix: z.enum(["mtrace", "csv", "json", "events.csv"]),
              text: z.string().max(2097152),
            })
            .strict(),
        )
        .min(1)
        .max(3),
    })
    .strict(),
  z.object({ ...base, op: z.literal("check") }).strict(),
  z.object({ ...base, op: z.literal("close") }).strict(),
]);
export const traceReply = z
  .object({
    version: z.literal(1),
    state: z.enum(["written", "cancelled", "space", "quota", "failed", "unavailable"]),
    bytes: z.number().int().nonnegative(),
    firstSegment: positive,
  })
  .strict();
export type TraceCommand = z.infer<typeof traceCommand>;
export type TraceReply = z.infer<typeof traceReply>;
export type TracePort = (command: TraceCommand) => Promise<TraceReply>;
export interface TraceSource {
  name: string;
  size: number;
  read: (start: number, length: number) => Promise<Uint8Array>;
}
