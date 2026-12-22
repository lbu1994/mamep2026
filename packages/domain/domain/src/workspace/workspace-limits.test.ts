import { it, expect } from "vitest";
import { validateRowExpansion } from "./workspace-limits";

it("counts bit rows only for the binary display type", () => {
  const rows = Array(6000).fill({ dataType: "hex", bitNames: [["Trip"]] });
  expect(validateRowExpansion(rows).ok).toBe(true);
  expect(
    validateRowExpansion(rows.map(() => ({ dataType: "binary" }))).ok,
  ).toBe(false);
});
