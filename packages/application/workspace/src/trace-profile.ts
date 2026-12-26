import { traceOperators } from "@mamep2026/domain";
import { z } from "zod";

const id = z.string().min(1).max(200);
const group = z.number().int().min(1).max(32);
const size = z.number().min(0).max(100000);
const duration = z.number().int().min(0).max(86400000);
const trigger = z
  .object({
    mode: z.enum(["once", "repeat"]),
    logic: z.enum(["all", "any"]),
    rules: z
      .array(
        z
          .object({ channel: id, op: z.enum(traceOperators), low: z.number(), high: z.number() })
          .strict()
          .refine((c) => !["inside", "outside", "enter", "exit"].includes(c.op) || c.high >= c.low),
      )
      .min(1)
      .max(8),
    hysteresis: z.number().nonnegative(),
    holdoff: duration,
    sustain: duration.positive(),
    unit: z.enum(["points", "ms"]),
    range: z.enum(["points", "ms", "percent"]),
    before: duration,
    after: duration,
  })
  .strict()
  .refine((t) => t.range !== "percent" || t.before + t.after === 100);
const channel = z
  .object({
    id,
    rowId: id,
    address: z.number().int().min(0).max(0xffffffff),
    quantity: z.number().int().min(1).max(125),
    name: z.string().max(4096),
    type: id,
    unit: z.string().max(4096),
    order: z
      .object({
        byteOrder: z.enum(["big", "little"]).optional(),
        wordOrder: z.enum(["high-first", "low-first"]).optional(),
      })
      .strict()
      .optional(),
    scalar: z.boolean(),
    color: z.number().int().nonnegative(),
    enabled: z.boolean(),
    visible: z.boolean(),
    group,
    scale: z.number(),
    offset: z.number(),
    digits: z.number().int().min(-1).max(15),
    stroke: z.number().min(1).max(5).optional(),
    axisId: group.optional(),
  })
  .strict();
const scale = z
  .object({
    group,
    id: group,
    side: z.enum(["left", "right"]),
    lower: z.number().nullable(),
    upper: z.number().nullable(),
  })
  .strict()
  .refine((s) => (s.lower === null ? s.upper === null : s.upper !== null && s.upper > s.lower));
const unique = (items: { id: string }[]) => new Set(items.map((item) => item.id)).size === items.length;
export const traceProfiles = z
  .array(
    z
      .object({
        id,
        number: z.number().int().positive(),
        name: z.string().trim().min(1).max(80),
        open: z.boolean(),
        channels: z.array(channel).max(32).refine(unique),
        config: z
          .object({
            interval: z.number().int().min(1).max(60000),
            limit: z.number().int().min(1).max(10000000),
            unit: z.enum(["points", "seconds"]),
            mode: z.enum(["continuous", "single"]),
          })
          .strict(),
        mode: z.enum(["wave", "data", "split"]),
        format: z.enum(["value", "raw", "both"]),
        axis: z.enum(["elapsed", "timestamp", "no"]),
        side: z.boolean().nullable(),
        split: z.number().min(15).max(85),
        width: z.number().min(15).max(46),
        box: z
          .object({ x: size, y: size, width: size.positive(), height: size.positive(), max: z.boolean() })
          .strict()
          .optional(),
        scales: z.array(scale).max(32),
        heights: z
          .record(z.string().regex(/^(?:[1-9]|[12][0-9]|3[0-2])$/), z.number().min(0.01).max(32))
          .optional(),
        columns: z.array(z.enum(["timestamp", "elapsed", "duration", "interval", "status"])).max(5),
        columnWidths: z
          .record(z.string().max(256), z.number().min(48).max(1000))
          .refine((v) => Object.keys(v).length <= 80),
        analysis: z.enum(["measure", "stats"]).nullable(),
        scope: z.enum(["all", "visible", "cursors"]),
        recording: z
          .object({
            format: z.enum(["csv", "mtrace"]),
            split: z.enum(["size", "time", "none"]),
            mb: size.positive(),
            minutes: size.positive(),
            limit: size.positive(),
            global: size.positive(),
            free: size.positive(),
            policy: z.enum(["memory", "stop", "cycle"]),
            reuse: z.boolean(),
          })
          .strict()
          .optional(),
        trigger: trigger.optional(),
        waitSeconds: z.number().int().min(0).max(86400),
        log: z.enum(["all", "errors", "off"]),
      })
      .strict(),
  )
  .max(128)
  .refine(unique);
