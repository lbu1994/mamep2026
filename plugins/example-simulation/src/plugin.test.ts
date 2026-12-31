import { expect, it } from "vitest";
import { generate } from "./plugin";
it("generates one bounded sample per requested address", async () => {
  const request = {
    slaveAddress: 1,
    tableType: "input-register" as const,
    startAddress: 0,
    quantity: 3,
    simulationTimeMs: 0,
  };
  expect(await generate("sensors", request)).toEqual([75, 225, 33]);
  expect(
    await generate("sensors", { ...request, tableType: "coil", quantity: 4 }),
  ).toEqual([1, 1, 1, 0]);
});
