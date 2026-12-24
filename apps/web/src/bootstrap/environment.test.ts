import { afterEach, expect, it, vi } from "vitest";
import { environmentLanguage, watchSystemTheme } from "./environment";

afterEach(() => vi.unstubAllGlobals());

it.each(["zh-CN", "ZH_sg", "zh-Hans", "zh-Hans-TW", "zh-Hans-CN"])(
  "selects Simplified Chinese for %s", (tag) => {
    expect(environmentLanguage({}, null, tag)).toBe("zh-CN");
  },
);

it.each(["zh", "zh-TW", "zh-HK", "zh-MO", "zh-Hant-CN", "ja-JP", "en-US", "", "zh-CN-!"])(
  "selects English for %s", (tag) => {
    expect(environmentLanguage({}, null, tag)).toBe("en-US");
  },
);

it("uses the editor or versioned host locale before the browser preference", () => {
  expect(environmentLanguage({ mamepLanguage: "en-US" }, null, "zh-CN")).toBe("en-US");
  expect(environmentLanguage({}, { platform: "winform", bridgeVersion: 0, locale: "zh_CN" }, "fr")).toBe("zh-CN");
  expect(environmentLanguage({}, { platform: "winform", bridgeVersion: 1, locale: "zh-CN" }, "fr")).toBe("en-US");
});

it("reads the Electron bootstrap before loading the workspace", () => {
  vi.stubGlobal("window", {
    navigator: { language: "en-US" },
    mamepHost: { platform: "electron", bootstrap: { version: 0, language: "zh-CN" } },
  });
  expect(environmentLanguage()).toBe("zh-CN");
});

it("refreshes on resume and stops updating after host cancellation", () => {
  const page = new EventTarget();
  const scheme = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal("document", page);
  vi.stubGlobal("matchMedia", () => scheme);
  const controller = new AbortController();
  const update = vi.fn();
  watchSystemTheme(controller.signal, update);
  scheme.matches = false;
  scheme.dispatchEvent(new Event("change"));
  scheme.matches = true;
  page.dispatchEvent(new Event("visibilitychange"));
  controller.abort();
  scheme.dispatchEvent(new Event("change"));
  page.dispatchEvent(new Event("visibilitychange"));
  expect(update.mock.calls).toEqual([["dark"], ["light"], ["dark"]]);
});
