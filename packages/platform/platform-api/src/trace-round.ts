import { z } from "zod";

export function traceRoundSchema<T extends z.ZodType>(route: T) {
  return z
    .object({
      version: z.literal(1),
      taskId: z.string().min(1).max(200),
      key: z.string().min(1),
      sheetId: z.string().min(1),
      generation: z.number().int().positive(),
      connectionId: z.string().min(1),
      sequence: z.number().int().positive(),
      resumed: z.boolean().optional(),
      expired: z.boolean().optional(),
      route,
      timestamp: z.number(),
      elapsed: z.number().nonnegative(),
      duration: z.number().nonnegative(),
      interval: z.number().int().min(1).max(60000),
      last: z.boolean(),
      blocks: z
        .array(
          z
            .object({
              rowId: z.string().min(1),
              requestId: z.string().min(1),
              address: z.number().int().min(0).max(0xffffffff),
              quantity: z.number().int().min(1).max(125),
              words: z.array(z.number().int().min(0).max(65535)).max(125),
              error: z.string().min(1).optional(),
            })
            .refine((block) => block.words.length === (block.error ? 0 : block.quantity)),
        )
        .max(32),
    })
    .strict()
    .refine((event) => (event.expired ? event.last && !event.blocks.length : event.blocks.length > 0));
}
