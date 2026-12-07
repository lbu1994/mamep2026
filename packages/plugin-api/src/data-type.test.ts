import { describe, expect, it } from "vitest";
import { createDataTypeRegistry, PLUGIN_DATA_TYPE_MAX_UNITS, type PluginDataTypeHandlers } from "./data-type";
import { ok } from "@mamep2026/domain";

const handlers: PluginDataTypeHandlers = {
  unitCount: 1,
  parse: (text) => ok({ units: [Number(text) || 0] }),
  format: (units) => String(units[0]),
};

describe("DataTypeRegistry（ADR-043 E-3）", () => {
  it("register/get/list：注册顺序保留，同 id 重复注册报错", () => {
    const registry = createDataTypeRegistry();
    expect(registry.register("my-plugin:speed", handlers).ok).toBe(true);
    expect(registry.register("my-plugin:mode", handlers).ok).toBe(true);
    expect(registry.list()).toEqual(["my-plugin:speed", "my-plugin:mode"]);
    expect(registry.get("my-plugin:speed")).toBeDefined();
    expect(registry.get("nope")).toBeUndefined();

    const dup = registry.register("my-plugin:speed", handlers);
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.error.code).toBe("PLUGIN_DATA_TYPE_ALREADY_REGISTERED");
    }
  });

  it("拒绝非法单元数（0、小数、超过上限）", () => {
    const registry = createDataTypeRegistry();
    for (const unitCount of [0, 1.5, PLUGIN_DATA_TYPE_MAX_UNITS + 1, Number.NaN]) {
      const result = registry.register(`my-plugin:bad-${unitCount}`, { ...handlers, unitCount });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("PLUGIN_DATA_TYPE_INVALID_UNIT_COUNT");
    }
    expect(registry.list()).toEqual([]);
    expect(registry.register("my-plugin:max", { ...handlers, unitCount: PLUGIN_DATA_TYPE_MAX_UNITS }).ok).toBe(true);
  });
});
