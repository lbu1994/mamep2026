import { resolveTheme } from "@mamep2026/domain";
import { describe, expect, it } from "vitest";
import { buildBootThemeScript } from "./boot-theme-script";
import {
  BOOT_PREFERENCES_KEY,
  BOOT_PREFERENCES_VERSION,
  HOST_THEME_ATTRIBUTE,
  readBootPreferences,
  type BootPreferencesStorage,
} from "./boot-preferences";

interface ScriptEnv {
  /** 缓存原文；undefined 表示 getItem 返回 null（无缓存）。 */
  raw?: string;
  dark?: boolean;
  /** 宿主标记（`data-mamep-host-theme`）；undefined 表示属性缺失。 */
  host?: string;
  /** 模拟 `localStorage` 访问或读取抛错（隐私模式 / 策略禁用）。 */
  storageThrows?: boolean;
}

/** 执行前置脚本，返回其写入的 `data-mamep-theme`。 */
function runBootScript(env: ScriptEnv): string | undefined {
  const attributes: Record<string, string> = {};
  const documentElement = {
    getAttribute: (name: string): string | null =>
      name === HOST_THEME_ATTRIBUTE ? (env.host ?? null) : null,
    setAttribute: (name: string, value: string): void => {
      attributes[name] = value;
    },
  };
  const storage = {
    getItem: (key: string): string | null => {
      if (env.storageThrows === true) throw new Error("SecurityError");
      return key === BOOT_PREFERENCES_KEY ? (env.raw ?? null) : null;
    },
  };
  const run = new Function("document", "localStorage", "matchMedia", buildBootThemeScript());
  run({ documentElement }, storage, () => ({ matches: env.dark === true }));
  return attributes["data-mamep-theme"];
}

function payload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: BOOT_PREFERENCES_VERSION,
    theme: "dark",
    themePrimary: null,
    themePrimarySeed: null,
    language: "zh-CN",
    ...overrides,
  });
}

/** 与脚本读取同一份缓存的 TS 侧结果（作为基准）。 */
function tsTheme(raw: string | undefined, host: string | undefined): string {
  const storage: BootPreferencesStorage = {
    getItem: () => raw ?? null,
    setItem: () => undefined,
  };
  const hostTheme = host === "light" || host === "dark" ? host : null;
  return resolveTheme(readBootPreferences(storage)?.theme ?? "auto", hostTheme ?? "light");
}

describe("buildBootThemeScript：缓存与默认值", () => {
  it("无缓存、无宿主标记 → light", () => {
    expect(runBootScript({})).toBe("light");
  });

  it("合法深色缓存 → dark；合法明亮缓存 → light", () => {
    expect(runBootScript({ raw: payload() })).toBe("dark");
    expect(runBootScript({ raw: payload({ theme: "light" }) })).toBe("light");
  });

  it("旧缓存（无 themePrimarySeed 字段）仍然有效", () => {
    const legacy = JSON.stringify({
      version: BOOT_PREFERENCES_VERSION,
      theme: "dark",
      themePrimary: null,
      language: "en-US",
    });
    expect(runBootScript({ raw: legacy })).toBe("dark");
  });

  it("损坏 JSON / 空串 / 非对象 → light", () => {
    for (const raw of ["{bad json", "", "null", "[]", "42", '"dark"']) {
      expect(runBootScript({ raw })).toBe("light");
    }
  });

  it("版本不符 → light（整份缓存视为无效）", () => {
    expect(
      runBootScript({ raw: payload({ version: BOOT_PREFERENCES_VERSION + 1 }) }),
    ).toBe("light");
  });

  it("任一字段非法 → light（与 parseBootPreferences 一致，不能只看主题）", () => {
    const invalid = [
      { theme: "blue" },
      { language: "fr-FR" },
      { themePrimary: undefined },
      { themePrimary: 7 },
      { themePrimarySeed: 123 },
    ];
    for (const overrides of invalid) {
      expect(runBootScript({ raw: payload(overrides) })).toBe("light");
    }
  });

  it("存储访问抛错 → light（不抛出）", () => {
    expect(runBootScript({ raw: payload(), storageThrows: true })).toBe("light");
  });
});

describe("buildBootThemeScript：宿主标记（VSCode 编辑器主题）", () => {
  it("uses the editor only in automatic mode", () => {
    expect(runBootScript({ raw: payload({ theme: "light" }), host: "dark" })).toBe("light");
    expect(runBootScript({ raw: payload(), host: "light" })).toBe("dark");
    expect(runBootScript({ raw: payload({ theme: "auto" }), host: "dark" })).toBe("dark");
    expect(runBootScript({ host: "light", dark: true })).toBe("light");
  });

  it("uses the current media query on cache misses, invalid data and auto", () => {
    expect(runBootScript({ dark: true })).toBe("dark");
    expect(runBootScript({ dark: true, storageThrows: true })).toBe("dark");
    expect(runBootScript({ dark: true, raw: payload({ theme: "auto" }) })).toBe("dark");
    expect(runBootScript({ dark: true, raw: payload({ theme: "light" }) })).toBe("light");
  });

  it("宿主标记存在时即使缓存损坏也生效", () => {
    expect(runBootScript({ raw: "{bad json", host: "dark" })).toBe("dark");
  });

  it("非法宿主值忽略，回落到缓存", () => {
    expect(runBootScript({ raw: payload(), host: "high-contrast" })).toBe("dark");
    expect(runBootScript({ host: "" })).toBe("light");
  });
});

describe("buildBootThemeScript 与 TS 解析结果一致（防止两侧漂移）", () => {
  const rawSamples: Array<string | undefined> = [
    undefined,
    "",
    "{bad json",
    "null",
    payload(),
    payload({ theme: "auto" }),
    payload({ theme: "light" }),
    payload({ language: "en-US" }),
    payload({ version: 0 }),
    payload({ themePrimary: 1 }),
    payload({ themePrimarySeed: "#4f46e5" }),
    payload({ themePrimarySeed: 9 }),
  ];
  const hostSamples: Array<string | undefined> = [
    undefined,
    "light",
    "dark",
    "unknown",
  ];

  it("对所有缓存 × 宿主组合，脚本结果等于 resolveTheme 的主题", () => {
    for (const raw of rawSamples) {
      for (const host of hostSamples) {
        const env: ScriptEnv = {};
        if (raw !== undefined) env.raw = raw;
        if (host !== undefined) env.host = host;
        expect(runBootScript(env), `raw=${raw} host=${host}`).toBe(
          tsTheme(raw, host),
        );
      }
    }
  });
});
