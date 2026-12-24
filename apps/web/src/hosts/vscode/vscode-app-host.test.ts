/** Check the VSCode capability flags, workspace startup, theme events and clipboard bridge. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultRtuProfile, createEmptyWorkspace } from "@mamep2026/domain";
import { vscodeCapabilities } from "@mamep2026/platform-api";
import { buildTheme } from "@mamep2026/ui-theme";
import { useAppStore } from "@mamep2026/ui";
import { VscodeAppHost } from "./vscode-app-host";
import { serializeWorkspace } from "@mamep2026/workspace";
import { createFakeBridge, makeHost, themedCssVarSource } from "./vscode-app-host.test-utils";

describe("VscodeAppHost", () => {
  it("uses the host repository by default and restores without connecting", async () => {
    const { bridge } = createFakeBridge();
    const workspace = createEmptyWorkspace();
    workspace.name = "Host storage";
    vi.mocked(bridge.workspaceLoad).mockResolvedValue({
      ok: true,
      value: { content: serializeWorkspace(workspace), recoveryInfo: null },
    });
    vi.mocked(bridge.workspaceSave).mockResolvedValue({
      ok: true,
      value: null,
    });
    const host = new VscodeAppHost(bridge, {
      cssVarSource: { getPropertyValue: () => "" },
      scheduleFrame: (callback) => callback(),
    });
    const loaded = await host.loadWorkspace();
    expect(loaded).toMatchObject({ ok: true, value: { name: "Host storage" } });
    expect(bridge.workspaceLoad).toHaveBeenCalledOnce();
    expect(bridge.sessionConnect).not.toHaveBeenCalled();
    expect(bridge.sessionTcpConnect).not.toHaveBeenCalled();
    host.scheduleSave(workspace);
    expect((await host.flush()).ok).toBe(true);
    expect(bridge.workspaceSave).toHaveBeenCalledOnce();
    await host.dispose();
  });
  beforeEach(() => {
    // 重置共享 store 主题与主题令牌，避免跨测试污染。
    useAppStore.getState().setSystemTheme("light");
    useAppStore.getState().setTheme("auto");
    useAppStore.getState().setThemeConfig(null);
  });

  it("能力矩阵如实声明（RTU/TCP 已接线：modbusRtu/modbusTcp true、serialPorts enumerated）", () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    //能力矩阵读取即派生（基础值 + 已启用插件贡献）；无插件时与基础值深等。
    expect(host.capabilities).toEqual(vscodeCapabilities);
    expect(host.capabilities.modbusRtu).toBe(true);
    expect(host.capabilities.modbusTcp).toBe(true);
    expect(host.capabilities.serialPorts).toBe("enumerated");
    expect(host.capabilities.filesystem).toBe("unsupported");
    expect(host.isMockMode).toBe(false);
  });

  it("keeps a fixed theme and ignores a late initial result after an editor event", async () => {
    const { bridge, emit } = createFakeBridge();
    const host = makeHost(bridge);
    const state = useAppStore.getState();
    state.setTheme("dark");
    const workspace = useAppStore.getState().workspace;
    emit({ kind: "color-theme-changed", payload: { theme: "light" } });
    await Promise.resolve();
    expect(useAppStore.getState().workspace).toBe(workspace);
    expect(useAppStore.getState().theme).toBe("dark");
    state.setTheme("auto");
    expect(useAppStore.getState().theme).toBe("light");
    await host.dispose();
  });

  it("构造时经 get-color-theme 初始化共享 store 主题", async () => {
    const { bridge } = createFakeBridge();
    makeHost(bridge);
    await vi.waitFor(() => {
      expect(useAppStore.getState().theme).toBe("dark");
    });
    expect(bridge.getColorTheme).toHaveBeenCalled();
  });

  it("color-theme-changed 事件更新共享 store 主题", async () => {
    const { bridge, emit } = createFakeBridge();
    makeHost(bridge);
    // 先等构造期 get-color-theme 完成（默认 dark），再验证事件路径。
    await vi.waitFor(() => {
      expect(useAppStore.getState().theme).toBe("dark");
    });
    emit({ kind: "color-theme-changed", payload: { theme: "light" } });
    expect(useAppStore.getState().theme).toBe("light");
  });

  it("构造后读 --vscode-* 变量装配完整主题令牌到 store", async () => {
    const { bridge } = createFakeBridge();
    makeHost(bridge, {
      cssVarSource: themedCssVarSource({
        "--vscode-editor-background": "#1e1e1e",
        "--vscode-editor-foreground": "#d4d4d4",
      }),
    });
    // 等 get-color-theme（dark）完成后 themeConfig 以暗色重建。
    await vi.waitFor(() => {
      const config = useAppStore.getState().themeConfig;
      expect(config?.token?.colorBgContainer).toBe("#1e1e1e");
      expect(config?.token?.colorText).toBe("rgb(212, 212, 212)");
    });
  });

  it("color-theme-changed 事件重读 CSS 变量并重建主题令牌", async () => {
    const vars: Record<string, string> = {
      "--vscode-editor-background": "#1e1e1e",
      "--vscode-editor-foreground": "#d4d4d4",
    };
    const { bridge, emit } = createFakeBridge();
    makeHost(bridge, { cssVarSource: themedCssVarSource(vars) });
    await vi.waitFor(() => {
      expect(useAppStore.getState().theme).toBe("dark");
    });
    // 模拟宿主主题切换后 CSS 变量更新：事件触发重读应拿到新背景。
    vars["--vscode-editor-background"] = "#202020";
    emit({ kind: "color-theme-changed", payload: { theme: "dark" } });
    await vi.waitFor(() => {
      expect(useAppStore.getState().themeConfig?.token?.colorBgContainer).toBe("#202020");
    });
  });

  it("无 --vscode 变量时 themeConfig 回退 base（buildTheme 两态）", async () => {
    const { bridge } = createFakeBridge();
    makeHost(bridge);
    await vi.waitFor(() => {
      expect(useAppStore.getState().theme).toBe("dark");
    });
    const config = useAppStore.getState().themeConfig;
    // buildVscodeTheme({}, dark) = merge(buildTheme(dark), {}) → 品牌/状态来自 base。
    expect(config?.token?.colorPrimary).toBe(buildTheme(true).token?.colorPrimary);
    expect(config?.token?.colorBgContainer).toBe(buildTheme(true).token?.colorBgContainer);
  });

  it("剪贴板透传 VSCode 桥", async () => {
    const { bridge, copyCalls } = createFakeBridge();
    const host = makeHost(bridge);
    const result = await host.copyTextToClipboard("hello");
    expect(result.ok).toBe(true);
    expect(copyCalls).toEqual(["hello"]);
  });

  it("saveTextFile（CSV 导出）透传 VSCode 桥", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const result = await host.saveTextFile({
      suggestedName: "comm-log-rtu-20260828-102030.csv",
      content: "seq,timestamp\r\n",
      mimeType: "text/csv",
    });
    expect(result).toEqual({
      ok: true,
      value: { saved: true, filePath: null },
    });
    expect(bridge.saveTextFile).toHaveBeenCalledWith({
      suggestedName: "comm-log-rtu-20260828-102030.csv",
      content: "seq,timestamp\r\n",
      mimeType: "text/csv",
    });
  });

  it("openTextFile（工作区导入）透传 VSCode 桥", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const result = await host.openTextFile({
      suggestedName: "mamep-workspace.json",
    });
    expect(result).toEqual({
      ok: true,
      value: { content: '{"schemaVersion":4}' },
    });
    expect(bridge.openTextFile).toHaveBeenCalledWith({
      suggestedName: "mamep-workspace.json",
    });
  });

  it("工作区经注入仓储委托 inner（loadWorkspace 走通）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const result = await host.loadWorkspace();
    expect(result.ok).toBe(true);
  });

  it("连接不虚报成功（未选择串口返回校验错误）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const profile = createDefaultRtuProfile();
    const connect = await host.connect(profile, null);
    expect(connect.ok).toBe(false);
    if (!connect.ok) expect(connect.error.code).toBe("SERIAL_DEVICE_NOT_SELECTED");
  });
});
