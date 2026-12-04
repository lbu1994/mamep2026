import { z } from "zod";

const byte = z.number().int().min(0).max(255);
const size = z.number().int().min(1).max(253);

/** PDU offsets include the function byte. No framing rule can exceed Modbus limits. */
export const pduLengthRuleSchema = z
  .object({
    match: z
      .object({ offset: z.number().int().min(0).max(252), value: byte })
      .strict()
      .optional(),
    size,
    lengthField: z
      .object({
        offset: z.number().int().min(0).max(251),
        bytes: z.union([z.literal(1), z.literal(2)]),
        endian: z.enum(["big", "little"]),
      })
      .strict()
      .optional(),
  })
  .strict();

/** A single non-retrying Modbus exchange, without a transport handle. */
export const devicePduSchema = z
  .object({
    pdu: z.array(byte).min(1).max(253),
    response: z.array(pduLengthRuleSchema).min(1).max(8),
  })
  .strict();
export type DevicePdu = z.infer<typeof devicePduSchema>;

/** The host issues an opaque transfer token bound to the connection and plugin. */
export const deviceTransferRequestSchema = z.discriminatedUnion("action", [
  z
    .object({
      version: z.literal(1),
      action: z.literal("open"),
      pluginId: z.string().min(1).max(100),
      unitAddress: z.number().int().min(1).max(255),
    })
    .strict(),
  z
    .object({
      version: z.literal(1),
      action: z.literal("exchange"),
      pluginId: z.string().min(1).max(100),
      token: z.string().min(1).max(150),
      request: devicePduSchema,
    })
    .strict(),
  z
    .object({
      version: z.literal(1),
      action: z.literal("close"),
      pluginId: z.string().min(1).max(100),
      token: z.string().min(1).max(150),
    })
    .strict(),
]);
export const deviceTransferReplySchema = z
  .object({
    token: z.string().max(150).optional(),
    pdu: z.array(byte).max(253).optional(),
  })
  .strict();
export type DeviceTransferRequest = z.infer<typeof deviceTransferRequestSchema>;
export type DeviceTransferReply = z.infer<typeof deviceTransferReplySchema>;
