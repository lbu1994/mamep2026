import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { PluginRegistry } from "@mamep2026/plugin-api/host";
import type { OpenTextFileResponse } from "@mamep2026/platform-api";
import { type Result } from "@mamep2026/domain";
import { initI18n } from "../../i18n";
import { useAppStore } from "../../state/app-store";
import {
  renderSection,
  manifestJson,
  browserCaps,
  desktopCaps,
  setHostWithPlugin,
  pickManifestFile,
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
  describe("安装入口", () => {
    it("shows the Install Plugin button in the footer", () => {
      setHostWithPlugin(new PluginRegistry());
      renderSection();
      expect(screen.getByRole("button", { name: /Install Plugin/i })).toBeTruthy();
    });

    it("browser (upload): 文件选择器仅列出 JSON 包", () => {
      setHostWithPlugin(new PluginRegistry());
      renderSection();

      const input = screen.getByTestId("plugin-manifest-file-input");
      expect(input.getAttribute("accept")).toBe(".json,application/json");
    });

    it("browser (upload): file pick → security confirm → confirm registers installed plugin", async () => {
      const registry = new PluginRegistry();
      setHostWithPlugin(registry);
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      await pickManifestFile(
        JSON.stringify({
          format: "mamep-plugin",
          schemaVersion: 0,
          manifest: manifestJson,
        }),
      );

      // 安全确认展示来源/版本/权限/平台（§6.10.4）。
      expect(screen.getAllByText("Install this plugin?").length).toBeGreaterThan(0);
      expect(screen.getByText("Installed A")).toBeTruthy();
      expect(screen.getByText("1.0.0")).toBeTruthy();
      expect(screen.getByText("UI Contribution")).toBeTruthy();

      clickConfirmOk();

      await waitFor(() => {
        expect(registry.list()).toHaveLength(1);
        expect(registry.getSource("installed-a")).toBe("installed");
      });
      // 安装成功提示。
      await waitFor(() => {
        expect(screen.getByText("Plugin installed.")).toBeTruthy();
      });
    });

    const currentPackage = {
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest: manifestJson,
    };
    it.each([
      ["bare.json", JSON.stringify(manifestJson)],
      ["old.json", JSON.stringify({ ...currentPackage, schemaVersion: 1 })],
      [
        "legacy-api.json",
        JSON.stringify({
          ...currentPackage,
          manifest: { ...manifestJson, apiVersion: "2.2" },
        }),
      ],
      [
        "future-api.json",
        JSON.stringify({
          ...currentPackage,
          manifest: { ...manifestJson, apiVersion: "0.1" },
        }),
      ],
      ["standalone.js", "export function activate() {}"],
      ["standalone.mjs", "export function activate() {}"],
    ])("rejects %s before preview, registration or install", async (name, source) => {
      const registry = new PluginRegistry();
      const previewPluginEntry = vi.fn();
      const installPluginEntry = vi.fn();
      setHostWithPlugin(registry, {
        capabilities: { ...browserCaps, executablePlugins: true },
        previewPluginEntry,
        installPluginEntry,
      });
      renderSection();
      fireEvent.change(screen.getByTestId("plugin-manifest-file-input"), {
        target: { files: [new File([source], name)] },
      });
      await screen.findByText(
        "The plugin package or source integrity check is invalid. Rebuild or obtain the original package.",
      );
      expect(screen.queryByText("Install this plugin?")).toBeNull();
      expect(previewPluginEntry).not.toHaveBeenCalled();
      expect(installPluginEntry).not.toHaveBeenCalled();
      expect(registry.list()).toHaveLength(0);
    });

    it("browser (upload): invalid JSON shows an error and does not register", async () => {
      const registry = new PluginRegistry();
      setHostWithPlugin(registry);
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      const input = screen.getByTestId("plugin-manifest-file-input") as HTMLInputElement;
      fireEvent.change(input, {
        target: {
          files: [new File(["{ not-json"], "bad.json", { type: "application/json" })],
        },
      });

      await waitFor(() => {
        expect(
          screen.getByText(
            "The plugin package or source integrity check is invalid. Rebuild or obtain the original package.",
          ),
        ).toBeTruthy();
      });
      expect(registry.list()).toHaveLength(0);
    });

    it("browser (upload): schema-invalid manifest shows an error and does not register", async () => {
      const registry = new PluginRegistry();
      setHostWithPlugin(registry);
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      const input = screen.getByTestId("plugin-manifest-file-input") as HTMLInputElement;
      fireEvent.change(input, {
        target: {
          files: [
            new File([JSON.stringify({ id: "x" })], "bad-schema.json", {
              type: "application/json",
            }),
          ],
        },
      });
      await waitFor(() => {
        expect(
          screen.getByText(
            "The plugin package or source integrity check is invalid. Rebuild or obtain the original package.",
          ),
        ).toBeTruthy();
      });
      // 确认框不会出现（校验失败直接报错）。
      expect(screen.queryByText("Install this plugin?")).toBeNull();
      expect(registry.list()).toHaveLength(0);
    });

    it("browser (upload): node-only plugin rejected before confirm (platform guard)", async () => {
      const registry = new PluginRegistry({ executionPlatform: "web" });
      setHostWithPlugin(registry);
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      const input = screen.getByTestId("plugin-manifest-file-input") as HTMLInputElement;
      fireEvent.change(input, {
        target: {
          files: [
            new File(
              [
                JSON.stringify({
                  format: "mamep-plugin",
                  schemaVersion: 0,
                  manifest: {
                    ...manifestJson,
                    platform: { web: false, node: true },
                  },
                }),
              ],
              "node-only.json",
              { type: "application/json" },
            ),
          ],
        },
      });

      await waitFor(() => {
        expect(screen.getByText(/requires a platform not supported/i)).toBeTruthy();
      });
      expect(registry.list()).toHaveLength(0);
    });

    it("cancel on security confirm does not register", async () => {
      const registry = new PluginRegistry();
      setHostWithPlugin(registry);
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      await pickManifestFile(
        JSON.stringify({
          format: "mamep-plugin",
          schemaVersion: 0,
          manifest: manifestJson,
        }),
      );
      // 点击确认框的取消按钮（.ant-btn-default）。
      const cancel = document.querySelector(".ant-modal .ant-btn-default");
      expect(cancel).not.toBeNull();
      fireEvent.click(cancel as HTMLElement);
      await waitFor(() => {
        expect(registry.list()).toHaveLength(0);
      });
    });

    it("desktop (file): openTextFile content → security confirm → register", async () => {
      const registry = new PluginRegistry();
      const openTextFile = vi.fn(async (): Promise<Result<OpenTextFileResponse>> => ({
        ok: true,
        value: {
          content: JSON.stringify({
            format: "mamep-plugin",
            schemaVersion: 0,
            manifest: manifestJson,
          }),
        },
      }));
      setHostWithPlugin(registry, {
        capabilities: desktopCaps,
        openTextFile,
      });
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      await waitFor(() => {
        expect(openTextFile).toHaveBeenCalledWith({
          suggestedName: "plugin-manifest.json",
        });
      });
      await waitFor(() => {
        expect(screen.getAllByText("Install this plugin?").length).toBeGreaterThan(0);
      });
      clickConfirmOk();
      await waitFor(() => {
        expect(registry.getSource("installed-a")).toBe("installed");
      });
    });

    it("desktop (file): user cancel (content null) is a no-op", async () => {
      const registry = new PluginRegistry();
      const openTextFile = vi.fn(async (): Promise<Result<OpenTextFileResponse>> => ({
        ok: true,
        value: { content: null },
      }));
      setHostWithPlugin(registry, { capabilities: desktopCaps, openTextFile });
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      await waitFor(() => {
        expect(openTextFile).toHaveBeenCalled();
      });
      expect(registry.list()).toHaveLength(0);
    });

    it("unsupported capability shows an error and does nothing", async () => {
      const registry = new PluginRegistry();
      const openTextFile = vi.fn();
      setHostWithPlugin(registry, {
        capabilities: {
          modbusRtu: false,
          modbusTcp: false,
          serialPorts: "unsupported",
          filesystem: "unsupported",
          clipboard: false,
          nodePlugins: false,
          webPlugins: false,
          logExport: "unsupported",
          workspaceImport: "unsupported",
          workspaceExport: "unsupported",
          pluginInstall: "unsupported",
          executablePlugins: false,
          hostPlugins: false,
          backgroundLifecycle: false,
          keepAwake: false,
          hardwareBack: false,
          protocolExtensions: [],
          tableTypes: ["holding-register"],
        },
        openTextFile,
      });
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: /Install Plugin/i }));
      await waitFor(() => {
        expect(screen.getByText(/Plugin installation is not supported/i)).toBeTruthy();
      });
      expect(openTextFile).not.toHaveBeenCalled();
      expect(registry.list()).toHaveLength(0);
    });
  });

  describe("插件卸载", () => {
    it("installed 插件显示卸载按钮，builtin 不显示", () => {
      const registry = new PluginRegistry();
      registry.register(
        {
          id: "builtin-x",
          name: "Builtin Plugin",
          version: "1.0.0",
          apiVersion: "0.0",
          description: "Builtin.",
          platform: { web: true, node: false },
          permissions: [],
          contributes: { panels: [] },
        },
        { source: "builtin" },
      );
      registry.register(
        {
          id: "installed-x",
          name: "User Plugin",
          version: "1.0.0",
          apiVersion: "0.0",
          description: "Installed.",
          platform: { web: true, node: false },
          permissions: [],
          contributes: { panels: [] },
        },
        { source: "installed" },
      );
      setHostWithPlugin(registry);
      renderSection();

      const uninstall = screen.getByRole("button", { name: "Uninstall" });
      expect(uninstall.closest(".ant-listy-item")?.contains(screen.getByText("User Plugin"))).toBe(
        true,
      );
      expect(
        uninstall.closest(".ant-listy-item")?.contains(screen.getByText("Builtin Plugin")),
      ).toBe(false);
    });

    it("确认卸载后从列表移除并提示成功", async () => {
      const registry = new PluginRegistry();
      registry.register(
        {
          id: "installed-x",
          name: "User Plugin",
          version: "1.0.0",
          apiVersion: "0.0",
          description: "Installed.",
          platform: { web: true, node: false },
          permissions: [],
          contributes: { panels: [] },
        },
        { source: "installed" },
      );
      setHostWithPlugin(registry);
      renderSection();
      expect(registry.list()).toHaveLength(1);

      fireEvent.click(screen.getByRole("button", { name: "Uninstall" }));
      expect(screen.getAllByText("Uninstall this plugin?").length).toBeGreaterThan(0);
      clickConfirmOk();

      await waitFor(() => {
        expect(registry.list()).toHaveLength(0);
      });
      await waitFor(() => {
        expect(screen.getByText("Plugin uninstalled.")).toBeTruthy();
      });
    });

    it("取消确认不卸载", async () => {
      const registry = new PluginRegistry();
      registry.register(
        {
          id: "installed-x",
          name: "User Plugin",
          version: "1.0.0",
          apiVersion: "0.0",
          description: "Installed.",
          platform: { web: true, node: false },
          permissions: [],
          contributes: { panels: [] },
        },
        { source: "installed" },
      );
      setHostWithPlugin(registry);
      renderSection();

      fireEvent.click(screen.getByRole("button", { name: "Uninstall" }));
      const cancel = document.querySelector(".ant-modal .ant-btn-default");
      expect(cancel).not.toBeNull();
      fireEvent.click(cancel as HTMLElement);
      await waitFor(() => {
        expect(registry.list()).toHaveLength(1);
      });
    });
  });
});
