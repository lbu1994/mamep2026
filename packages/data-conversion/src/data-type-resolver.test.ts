import { describe, expect, it } from "vitest";
import {
  createDataTypeResolver,
  restrictDataTypeResolver,
  type PluginDataTypeHandlers,
} from "./data-type-resolver";

const failure = (code: string) => ({
  ok: false as const,
  error: {
    code,
    category: "validation" as const,
    severity: "error" as const,
    retryable: false,
    userMessageKey: "errors.internal",
    technicalMessage: code,
  },
});

/** 单单元插件类型（示例形态）。 */
const speedHandlers: PluginDataTypeHandlers = {
  unitCount: 1,
  parse: (text) => {
    const value = Number(text);
    return Number.isNaN(value)
      ? failure("BAD")
      : { ok: true as const, value: { units: [value] } };
  },
  format: (units) => `${units[0]} rpm`,
};

/** 四单元插件类型：每单元 8 位，大端拼成 32 位整数，并记录收到的地址。 */
const seenAddresses: number[] = [];
const longHandlers: PluginDataTypeHandlers = {
  unitCount: 4,
  parse: (text, { address }) => {
    seenAddresses.push(address);
    const value = Number(text);
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff)
      return failure("RANGE");
    return {
      ok: true as const,
      value: {
        units: [24, 16, 8, 0].map((shift) => (value >>> shift) & 0xff),
        writeMask: [0xff, 0xff, 0xff, 0xff],
      },
    };
  },
  format: (units) => String(units.reduce((acc, unit) => acc * 256 + unit, 0)),
};

describe("DataTypeResolver", () => {
  it("内置类型走内置解析/格式化", () => {
    const resolver = createDataTypeResolver();
    expect(resolver.isKnown("hex")).toBe(true);
    expect(resolver.isKnown("bool")).toBe(true);
    expect(resolver.isKnown("my-plugin:speed")).toBe(false);
    const parsed = resolver.parse("00AB", "hex");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toBe(0xab);
    expect(resolver.format(0xab, "hex")).toBe("00AB");
    expect(resolver.unitCount("hex")).toBeNull();
    expect(resolver.registerCounts("bool")).toEqual([1]);
    expect(resolver.isValidRegisterCount("bool", 1)).toBe(true);
    expect(resolver.isValidRegisterCount("bool", 2)).toBe(false);
  });

  it("未注册插件类型解析失败、格式化回退 hex、单元数未知", () => {
    const resolver = createDataTypeResolver();
    expect(resolver.isKnown("my-plugin:speed")).toBe(false);
    expect(resolver.unitCount("my-plugin:speed")).toBeNull();
    expect(resolver.parse("10", "my-plugin:speed").ok).toBe(false);
    expect(resolver.parseUnits("10", "my-plugin:speed", 0).ok).toBe(false);
    expect(resolver.format(0x1234, "my-plugin:speed")).toBe("1234");
    expect(resolver.registerCounts("my-plugin:speed")).toEqual([1]);
    expect(resolver.isValidRegisterCount("my-plugin:speed", 2)).toBe(false);
  });

  it("单单元插件类型：单值与单元两种入口一致", () => {
    const resolver = createDataTypeResolver();
    expect(resolver.register("my-plugin:speed", speedHandlers).ok).toBe(true);
    expect(resolver.isKnown("my-plugin:speed")).toBe(true);
    expect(resolver.list()).toEqual(["my-plugin:speed"]);
    expect(resolver.unitCount("my-plugin:speed")).toBe(1);
    const parsed = resolver.parse("1500", "my-plugin:speed");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toBe(1500);
    expect(resolver.format(1500, "my-plugin:speed")).toBe("1500 rpm");
    expect(resolver.registerCounts("my-plugin:speed")).toEqual([1]);
    expect(resolver.isValidRegisterCount("my-plugin:speed", 1)).toBe(true);
  });

  it("多单元插件类型：单元数、掩码与地址参数由插件决定", () => {
    const resolver = createDataTypeResolver();
    expect(resolver.register("my-plugin:long", longHandlers).ok).toBe(true);
    expect(resolver.unitCount("my-plugin:long")).toBe(4);
    expect(resolver.registerCounts("my-plugin:long")).toEqual([4]);
    expect(resolver.isValidRegisterCount("my-plugin:long", 4)).toBe(true);
    expect(resolver.isValidRegisterCount("my-plugin:long", 1)).toBe(false);

    const parsed = resolver.parseUnits("305419896", "my-plugin:long", 0x1000);
    expect(parsed).toEqual({
      ok: true,
      value: {
        units: [0x12, 0x34, 0x56, 0x78],
        writeMask: [0xff, 0xff, 0xff, 0xff],
      },
    });
    expect(seenAddresses.at(-1)).toBe(0x1000);
    expect(
      resolver.formatUnits([0x12, 0x34, 0x56, 0x78], "my-plugin:long", 0x1000),
    ).toBe("305419896");
    // 多单元类型不能用单值入口（会返回单元数错误，而不是静默取第一个单元）。
    expect(resolver.parse("1", "my-plugin:long").ok).toBe(false);
  });

  it("插件返回的单元数与声明不符时拒绝", () => {
    const resolver = createDataTypeResolver();
    resolver.register("my-plugin:bad", {
      unitCount: 2,
      parse: () => ({ ok: true as const, value: { units: [1] } }),
      format: () => "",
    });
    const parsed = resolver.parseUnits("1", "my-plugin:bad", 0);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok)
      expect(parsed.error.code).toBe("DATA_INVALID_REGISTER_COUNT");
  });

  it("受限解析器只放行当前激活的插件类型", () => {
    const resolver = createDataTypeResolver();
    resolver.register("my-plugin:speed", speedHandlers);
    resolver.register("other:speed", speedHandlers);
    const active = restrictDataTypeResolver(resolver, ["my-plugin:speed"]);
    expect(active.isKnown("other:speed")).toBe(false);
    expect(active.unitCount("other:speed")).toBeNull();
    expect(active.parseUnits("1", "other:speed", 0).ok).toBe(false);
    expect(active.unitCount("my-plugin:speed")).toBe(1);
    expect(active.list()).toEqual(["my-plugin:speed"]);
  });

  it("同 id 重复注册返回错误（不覆盖）", () => {
    const resolver = createDataTypeResolver();
    expect(resolver.register("dup", speedHandlers).ok).toBe(true);
    const second = resolver.register("dup", speedHandlers);
    expect(second.ok).toBe(false);
    if (!second.ok)
      expect(second.error.code).toBe("PLUGIN_DATA_TYPE_ALREADY_REGISTERED");
  });
});

it("rejects invalid widths and malformed unit or mask arrays at the host boundary", () => {
  const resolver = createDataTypeResolver();
  for (const unitCount of [0, 1.5, 121, NaN]) {
    expect(
      resolver.register("sample:bad", { ...speedHandlers, unitCount }).ok,
    ).toBe(false);
  }
  for (const [index, value] of [
    { units: [-1] },
    { units: [65536] },
    { units: [1.2] },
    { units: [2], writeMask: [] },
    { units: [2], writeMask: [NaN] },
    { units: [2], writeMask: [65536] },
  ].entries()) {
    const id = `sample:t${index}`;
    expect(
      resolver.register(id, {
        ...speedHandlers,
        parse: () => ({ ok: true, value }),
      }).ok,
    ).toBe(true);
    expect(resolver.parseUnits("", id, 0).ok).toBe(false);
  }
});
