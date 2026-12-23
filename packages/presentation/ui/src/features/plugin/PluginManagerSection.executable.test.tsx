import { extensionResources } from "@mamep2026/plugin-api/host";
import { describe, expect, it, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App as AntApp, ConfigProvider } from "antd";
import { PluginRegistry, type PluginManifest } from "@mamep2026/plugin-api/host";
import { type Result } from "@mamep2026/domain";
import type { AppHost } from "../../host/host";
import { initI18n } from "../../i18n";
import { useAppStore } from "../../state/app-store";
import { PluginManagerSection } from "./PluginManagerSection";
import {
  renderSection,
  manifestJson,
  browserCaps,
  setHostWithPlugin,
  pickPluginSourceFile,
  pluginEntryUnavailable,
  clickConfirmOk,
} from "./PluginManagerSection.test-utils";

describe("PluginManagerSection", () => {
  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      workspace: useAppStore.getState().workspace,
    });
  });
  describe("可执行 JSON 包安装（预览 + 执行模式授权 + 安装）", () => {
    const executableCaps = { ...browserCaps, executablePlugins: true } as const;
    const entrySource = JSON.stringify({
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest: manifestJson,
      resources: extensionResources("export {};"),
      integrity: {
        algorithm: "SHA-256",
        encoding: "utf-8",
        digest: "a".repeat(64),
      },
    });

    it.each(["isolated", "same-process"] as const)(
      "aborts %s consent when the user cancels the confirmation",
      async (requiredExecution) => {
        let signal: AbortSignal | undefined;
        const installPluginEntry = vi.fn();
        setHostWithPlugin(new PluginRegistry(), {
          capabilities: executableCaps,
          previewPluginEntry: vi.fn<AppHost["previewPluginEntry"]>(
            async (_source, _mode, previewSignal) => {
              signal = previewSignal;
              return {
                ok: true,
                value: {
                  ...manifestJson,
                  executionRequirements: { version: 0, requiredExecution },
                },
              };
            },
          ),
          installPluginEntry,
        });
        renderSection();
        await pickPluginSourceFile(entrySource);
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(signal?.aborted).toBe(true);
        expect(installPluginEntry).not.toHaveBeenCalled();
      },
    );

    it.each(["unmount", "close"] as const)(
      "cancels pending preview on %s without showing a late confirmation",
      async (action) => {
        let signal: AbortSignal | undefined;
        let resolvePreview: ((result: Result<PluginManifest>) => void) | undefined;
        const previewPluginEntry = vi.fn(
          (_source: string, _mode: unknown, previewSignal?: AbortSignal) => {
            signal = previewSignal;
            return new Promise<Result<PluginManifest>>((resolve) => {
              resolvePreview = resolve;
            });
          },
        );
        const installPluginEntry = vi.fn();
        setHostWithPlugin(new PluginRegistry(), {
          capabilities: executableCaps,
          previewPluginEntry,
          installPluginEntry,
        });
        const view = renderSection();
        fireEvent.change(screen.getByTestId("plugin-manifest-file-input"), {
          target: {
            files: [
              new File([entrySource], "plugin.json", {
                type: "application/json",
              }),
            ],
          },
        });
        await waitFor(() => expect(previewPluginEntry).toHaveBeenCalledOnce());
        if (action === "unmount") view.unmount();
        else
          view.rerender(
            <AntApp>
              <PluginManagerSection active={false} />
            </AntApp>,
          );
        expect(signal?.aborted).toBe(true);
        await act(async () => {
          resolvePreview?.({ ok: true, value: manifestJson });
        });
        expect(screen.queryByText("Install this plugin?")).toBeNull();
        expect(installPluginEntry).not.toHaveBeenCalled();
      },
    );

    it("destroys an open confirmation when settings closes", async () => {
      let signal: AbortSignal | undefined;
      const installPluginEntry = vi.fn();
      setHostWithPlugin(new PluginRegistry(), {
        capabilities: executableCaps,
        previewPluginEntry: async (_source, _mode, previewSignal) => {
          signal = previewSignal;
          return { ok: true, value: manifestJson };
        },
        installPluginEntry,
      });
      // Disable CSS motion: this test checks dialog ownership, not animation timing.
      const section = (active: boolean) => (
        <ConfigProvider theme={{ token: { motion: false } }}>
          <AntApp>
            <PluginManagerSection active={active} />
          </AntApp>
        </ConfigProvider>
      );
      const view = render(section(true));
      await pickPluginSourceFile(entrySource);
      view.rerender(section(false));
      expect(signal?.aborted).toBe(true);
      await waitFor(() => expect(screen.queryAllByText("Install this plugin?")).toHaveLength(0));
      expect(installPluginEntry).not.toHaveBeenCalled();
    });

    it("预览（隔离）→ 确认框展示清单与执行模式 → 按默认隔离安装", async () => {
      const registry = new PluginRegistry();
      const previewPluginEntry = vi.fn(async (): Promise<Result<PluginManifest>> => ({
        ok: true as const,
        value: manifestJson,
      }));
      const installPluginEntry = vi.fn(async (): Promise<Result<PluginManifest>> => ({
        ok: true as const,
        value: manifestJson,
      }));
      setHostWithPlugin(registry, {
        capabilities: executableCaps,
        previewPluginEntry,
        installPluginEntry,
      });
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      await pickPluginSourceFile(entrySource);

      // 预览：先用隔离模式加载 entry 提取 manifest（不注册）。
      expect(previewPluginEntry).toHaveBeenCalledWith(
        entrySource,
        "isolated",
        expect.any(AbortSignal),
      );
      expect(screen.getAllByText("Install this plugin?").length).toBeGreaterThan(0);
      expect(screen.getByText("Installed A")).toBeTruthy();
      expect(screen.getByText("Isolated worker")).toBeTruthy();
      expect(screen.queryByRole("radio")).toBeNull();
      expect(screen.queryByText(/full Node.js access/)).toBeNull();

      clickConfirmOk();
      await waitFor(() => {
        expect(installPluginEntry).toHaveBeenCalledWith(entrySource, "isolated");
      });
    });

    it("requires explicit consent for the declared same-process runtime", async () => {
      const requiredManifest: PluginManifest = {
        ...manifestJson,
        executionRequirements: {
          version: 0,
          requiredExecution: "same-process",
          reason: "Registers a codec.",
        },
      };
      const registry = new PluginRegistry();
      const installPluginEntry = vi.fn(async (): Promise<Result<PluginManifest>> => ({
        ok: true as const,
        value: manifestJson,
      }));
      setHostWithPlugin(registry, {
        capabilities: executableCaps,
        previewPluginEntry: vi.fn(async (): Promise<Result<PluginManifest>> => ({
          ok: true as const,
          value: requiredManifest,
        })),
        installPluginEntry,
      });
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      await pickPluginSourceFile(entrySource);
      expect(screen.queryByRole("radio")).toBeNull();
      expect(screen.getByText(/full Node.js access/)).toBeTruthy();
      expect(screen.getByText("Plugin-provided reason: Registers a codec.")).toBeTruthy();
      expect(installPluginEntry).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Authorize same-process execution and install",
        }),
      );

      await waitFor(() => {
        expect(installPluginEntry).toHaveBeenCalledWith(entrySource, "same-process");
      });
    });

    it("预览失败 → 提示错误且不安装", async () => {
      const registry = new PluginRegistry();
      const installPluginEntry = vi.fn();
      setHostWithPlugin(registry, {
        capabilities: executableCaps,
        previewPluginEntry: vi.fn(async () => pluginEntryUnavailable()),
        installPluginEntry,
      });
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      const input = screen.getByTestId("plugin-manifest-file-input") as HTMLInputElement;
      fireEvent.change(input, {
        target: {
          files: [
            new File([entrySource], "plugin.json", {
              type: "application/json",
            }),
          ],
        },
      });

      await waitFor(() => {
        // antd v6 的错误确认框同时渲染弹窗标题与确认标题两个节点。
        expect(
          screen.getAllByText("Failed to load the plugin entry.").length,
        ).toBeGreaterThan(0);
      });
      expect(screen.getByText("test stub")).toBeTruthy();
      expect(installPluginEntry).not.toHaveBeenCalled();
    });

    it("executablePlugins 不支持 → 普通可执行插件报错且不安装", async () => {
      const registry = new PluginRegistry();
      const installPluginEntry = vi.fn();
      // 预览先于能力检查：需要先解析清单资源判断是否为纯 JSON 设备包。
      const previewPluginEntry = vi.fn(
        async (): Promise<Result<PluginManifest>> => ({
          ok: true as const,
          value: manifestJson,
        }),
      );
      setHostWithPlugin(registry, {
        capabilities: browserCaps, // executablePlugins: false
        previewPluginEntry,
        installPluginEntry,
      });
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      const input = screen.getByTestId("plugin-manifest-file-input") as HTMLInputElement;
      fireEvent.change(input, {
        target: {
          files: [
            new File([entrySource], "plugin.json", {
              type: "application/json",
            }),
          ],
        },
      });
      await waitFor(() => {
        expect(screen.getByText(/Executable plugins are not supported/i)).toBeTruthy();
      });
      expect(previewPluginEntry).toHaveBeenCalledOnce();
      expect(installPluginEntry).not.toHaveBeenCalled();
      expect(registry.list()).toHaveLength(0);
    });
  });
});
