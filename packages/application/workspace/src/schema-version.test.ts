import { describe, expect, it } from "vitest";
import { createEmptyWorkspace } from "@mamep2026/domain";
import { parseWorkspaceData, serializeWorkspace } from "./schema";

describe("workspace schema version", () => {
  it.each([undefined, null, "0", -1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])(
    "rejects %s without changing the source",
    (schemaVersion) => {
      const source = {
        ...JSON.parse(serializeWorkspace(createEmptyWorkspace())),
        schemaVersion,
      };
      const before = structuredClone(source);
      expect(parseWorkspaceData(source)).toMatchObject({
        ok: false,
        error: { code: "WORKSPACE_SCHEMA_INVALID" },
      });
      expect(source).toEqual(before);
    },
  );
});
