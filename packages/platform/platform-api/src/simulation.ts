import { z } from "zod";

export const simulationKey = z
  .string()
  .regex(
    /^(?:workspace(?:-backup|-recovery-(?:backup-)?[a-f0-9]{64})?|device(?:-backup)?|appearance)$/,
  );
const base = {
  version: z.literal(1),
  channel: z.literal("simulation"),
  id: z.string().min(1).max(80),
};
export const simulationRequest = z.discriminatedUnion("op", [
  z.object({ ...base, op: z.literal("open") }).strict(),
  z.object({ ...base, op: z.literal("plugins") }).strict(),
  z.object({ ...base, op: z.literal("get"), key: simulationKey }).strict(),
  z.object({ ...base, op: z.literal("remove"), key: simulationKey }).strict(),
  z
    .object({
      ...base,
      op: z.literal("put"),
      key: simulationKey,
      value: z.string().max(64 * 1024 * 1024),
    })
    .strict(),
]);
export type SimulationRequest = z.infer<typeof simulationRequest>;
export const simulationReply = z
  .object({ ...base, ok: z.boolean(), value: z.string().nullable() })
  .strict();

export interface SimulationStorage {
  get(key: string): Promise<string | undefined>;
  put(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  plugins(): Promise<unknown>;
  open(): Promise<void>;
}
export async function handleSimulation(
  raw: unknown,
  child: boolean,
  storage: SimulationStorage,
) {
  const req = simulationRequest.parse(raw);
  const { id, version, channel } = req;
  try {
    if (
      child
        ? req.op === "open"
        : !(req.op === "open" || (req.op === "put" && req.key === "appearance"))
    )
      throw Error("Invalid simulation operation");
    let value: string | null = null;
    switch (req.op) {
      case "open":
        await storage.open();
        break;
      case "plugins":
        value = JSON.stringify(await storage.plugins());
        break;
      case "get":
        value = (await storage.get(req.key)) ?? null;
        break;
      case "remove":
        await storage.remove(req.key);
        break;
      case "put":
        await storage.put(req.key, req.value);
        break;
    }
    return { id, version, channel, ok: true, value };
  } catch (e) {
    return { id, version, channel, ok: false, value: String(e) };
  }
}
