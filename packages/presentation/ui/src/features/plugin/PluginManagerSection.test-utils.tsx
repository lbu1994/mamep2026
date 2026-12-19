import { expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App as AntApp } from "antd";
import { PluginRegistry, type PluginManifest } from "@mamep2026/plugin-api/host";
import { browserCapabilities } from "@mamep2026/domain";
import type { AppHost } from "../../host/host";
import { useAppStore } from "../../state/app-store";
import { PluginManagerSection } from "./PluginManagerSection";

// PluginManagerSection 使用 App.useApp()（antd message/modal），测试渲染必须包 <AntApp>。
// 插件管理为 Settings「Plugins」页签内的内联区块，无需开合状态。
export function renderSection(): ReturnType<typeof render> {
  return render(
    <AntApp>
      <PluginManagerSection />
    </AntApp>,
  );
}

export const manifestJson: PluginManifest = {
  id: "installed-a",
  name: "Installed A",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "A user-installed plugin.",
  author: "Someone",
  platform: { web: true, node: false },
  requiredCapabilities: [],
  permissions: ["ui-contribution"],
  contributes: { panels: [] },
};

export const browserCaps = {
  ...browserCapabilities,
  executablePlugins: false,
  protocolExtensions: [],
  tableTypes: ["holding-register"],
} as const;

export const desktopCaps = {
  ...browserCapabilities,
  modbusTcp: true,
  serialPorts: "enumerated",
  filesystem: "full",
  logExport: "save-dialog",
  workspaceImport: "file",
  workspaceExport: "save-dialog",
  pluginInstall: "file",
  executablePlugins: false,
  backgroundLifecycle: false,
  protocolExtensions: [],
  tableTypes: ["holding-register"],
} as const;

/** 注入 host 桩：pluginRegistry + 能力矩阵 + 可选 openTextFile。 */
export function setHostWithPlugin(
  registry: PluginRegistry,
  overrides: Partial<AppHost> = {},
): void {
  useAppStore.setState({
    host: {
      pluginRegistry: registry,
      capabilities: browserCaps,
      openTextFile: vi.fn(),
      // 安装入口为「预览 + 安装」两步（host 承担 entry 加载）。
      startPlugins: vi.fn(async () => undefined),
      flushPlugins: vi.fn(async () => ({
        ok: true as const,
        value: undefined,
      })),
      previewPluginEntry: vi.fn(async () => pluginEntryUnavailable()),
      setPluginEnabled: vi.fn(async (id: string, enabled: boolean) => {
        registry.setEnabled(id, enabled);
        return { ok: true as const, value: undefined };
      }),
      installPluginEntry: vi.fn(async () => pluginEntryUnavailable()),
      ...overrides,
    } as unknown as AppHost,
  });
}

/** 触发隐藏文件选择并读取 manifest 文本，等待安全确认框出现。 */
export async function pickManifestFile(text: string): Promise<void> {
  const input = screen.getByTestId("plugin-manifest-file-input") as HTMLInputElement;
  const file = new File([text], "plugin.json", { type: "application/json" });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => {
    expect(screen.getAllByText("Install this plugin?").length).toBeGreaterThan(0);
  });
}

/** 触发隐藏文件选择并读取单文件 JS 插件，等待安全确认框出现。 */
export async function pickPluginSourceFile(text: string, name = "plugin.json"): Promise<void> {
  const input = screen.getByTestId("plugin-manifest-file-input") as HTMLInputElement;
  const file = new File([text], name, { type: "application/json" });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => {
    expect(screen.getAllByText("Install this plugin?").length).toBeGreaterThan(0);
  });
}

/** 插件入口加载失败的结构化错误（默认为测试桩）。 */
export function pluginEntryUnavailable() {
  return {
    ok: false as const,
    error: {
      code: "PLUGIN_LOAD_FAILED",
      category: "plugin" as const,
      severity: "error" as const,
      retryable: false,
      userMessageKey: "errors.pluginLoadFailed",
      technicalMessage: "test stub",
    },
  };
}

/** 点击确认框的 OK（antd Modal primary 按钮）。 */
export function clickConfirmOk(): void {
  const ok = document.querySelector(".ant-modal .ant-btn-primary");
  expect(ok).not.toBeNull();
  fireEvent.click(ok as HTMLElement);
}
