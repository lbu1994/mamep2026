import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { PluginRegistry } from "@mamep2026/plugin-api/host";
import { initI18n } from "../../i18n";
import {
  renderSection,
  setHostWithPlugin,
  clickConfirmOk,
} from "./PluginManagerSection.test-utils";

describe("清理不受支持的插件记录", () => {
  const unsupported = [
    {
      pluginId: "old-api",
      index: 0,
      errorCode: "PLUGIN_VERSION_INCOMPATIBLE",
      message: "apiVersion differs",
    },
  ];

  it("没有不可用记录时按钮禁用，且位于安装按钮左侧", async () => {
    await initI18n("en-US");
    setHostWithPlugin(new PluginRegistry());
    renderSection();
    const cleanup = screen.getByRole("button", {
      name: /Clean up unsupported plugins/i,
    }) as HTMLButtonElement;
    const install = screen.getByRole("button", { name: /Install Plugin/i });
    expect(cleanup.disabled).toBe(true);
    expect(
      cleanup.compareDocumentPosition(install) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("存在不可用记录时启用，确认后调用宿主清理", async () => {
    await initI18n("en-US");
    const registry = new PluginRegistry();
    registry.setUnsupportedStoredPlugins(unsupported);
    const cleanupUnsupportedPlugins = vi.fn(async () => ({
      ok: true as const,
      value: { removed: 1 },
    }));
    setHostWithPlugin(registry, { cleanupUnsupportedPlugins });
    renderSection();

    const button = screen.getByRole("button", {
      name: /Clean up unsupported plugins/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });
    clickConfirmOk();
    await waitFor(() => expect(cleanupUnsupportedPlugins).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(screen.getAllByText("Removed 1 unsupported plugin record.").length).toBeGreaterThan(0);
    });
  });

  it("清理失败时提示错误且按钮仍可用", async () => {
    await initI18n("en-US");
    const registry = new PluginRegistry();
    registry.setUnsupportedStoredPlugins(unsupported);
    const cleanupUnsupportedPlugins = vi.fn(async () => ({
      ok: false as const,
      error: {
        code: "PLUGIN_STORE_WRITE_FAILED",
        category: "plugin" as const,
        severity: "error" as const,
        retryable: false,
        userMessageKey: "errors.pluginStoreError",
        technicalMessage: "boom",
      },
    }));
    setHostWithPlugin(registry, { cleanupUnsupportedPlugins });
    renderSection();

    const button = screen.getByRole("button", {
      name: /Clean up unsupported plugins/i,
    }) as HTMLButtonElement;
    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });
    clickConfirmOk();
    await waitFor(() => {
      expect(screen.getByText("Failed to persist the installed plugin.")).toBeTruthy();
    });
    expect(button.disabled).toBe(false);
  });
});
