import { z } from "zod";
export const generationSchema = z
  .strictObject({
    slaveAddress: z.int().min(1).max(247),
    tableType: z.enum([
      "holding-register",
      "input-register",
      "coil",
      "discrete-input",
    ]),
    startAddress: z.int().min(0).max(65535),
    quantity: z.int().min(1).max(2000),
    simulationTimeMs: z.int().nonnegative(),
  })
  .refine(
    (r) =>
      r.startAddress + r.quantity <= 65536 &&
      (!r.tableType.endsWith("register") || r.quantity <= 125),
  );
export type SimulationGenerationRequest = z.infer<typeof generationSchema>;
export type SimulationGenerator = (
  id: string,
  request: SimulationGenerationRequest,
) => readonly number[] | Promise<readonly number[]>;
export const generatedWords = z
  .array(z.int().min(0).max(65535))
  .min(1)
  .max(2000);
