/**
 * 运行时平台探测：WinForm（WebView2）标记的判定顺序（node 环境）。
 * 宿主桥（Electron / VSCode）优先；WinForm 标记次之；Capacitor 最后。
 */
import { describe, expect, it } from "vitest";
import type { MamepHostApi } from "@mamep2026/platform-api";
import { detectAppPlatform } from "./platform-detect";

const winformGlobal = { mamepWinForm: { platform: "winform", bridgeVersion: 0 } };
const electronBridge = { platform: "electron" } as MamepHostApi;

describe("detectAppPlatform（WinForm）", () => {
  it("只有 WinForm 标记、无宿主桥 → winform", () => {
    expect(detectAppPlatform({ bridge: undefined, globalObject: winformGlobal })).toBe("winform");
  });

  it("宿主桥仍优先于 WinForm 标记", () => {
    expect(detectAppPlatform({ bridge: electronBridge, globalObject: winformGlobal })).toBe("electron");
  });

  it("WinForm 标记优先于 Capacitor", () => {
    const both = { ...winformGlobal, Capacitor: { getPlatform: () => "android" } };
    expect(detectAppPlatform({ bridge: undefined, globalObject: both })).toBe("winform");
  });

  it("只有 WebView2 通用对象、没有 WinForm 标记 → 不误判为 winform", () => {
    expect(
      detectAppPlatform({ bridge: undefined, globalObject: { chrome: { webview: {} } } }),
    ).toBe("browser");
  });
});
