import { extensionResources } from "@mamep2026/plugin-api/host";
import { describe, expect, it, beforeEach, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { PluginRegistry } from "@mamep2026/plugin-api/host";
import { initI18n } from "../../i18n";
import { useAppStore } from "../../state/app-store";
import {
  renderSection,
  manifestJson,
  browserCaps,
  setHostWithPlugin,
  pickManifestFile,
  pluginEntryUnavailable,
  clickConfirmOk,
} from "./PluginManagerSection.test-utils";

it("updates host errors reactively and reloads without reinstalling", async () => {
  await initI18n("en-US");
  const registry = new PluginRegistry();
  registry.register(manifestJson, { source: "installed" });
  const reloadHostPlugin = vi.fn(async () => {
    registry.applyHostSnapshot({
      schemaVersion: 0,
      revision: 2,
      error: null,
      plugins: [
        {
          pluginId: manifestJson.id,
          generation: 2,
          contentDigest: null,
          stage: "active",
          contributions: {
            protocolIds: [],
            dataTypeIds: [],
            addressTransformIds: [],
          },
          errors: [],
        },
      ],
    });
    return { ok: true as const, value: undefined };
  });
  setHostWithPlugin(registry, { reloadHostPlugin });
  renderSection();
  act(() =>
    registry.applyHostSnapshot({
      schemaVersion: 0,
      revision: 1,
      error: null,
      plugins: [
        {
          pluginId: manifestJson.id,
          generation: 1,
          contentDigest: null,
          stage: "failed",
          contributions: {
            protocolIds: [],
            dataTypeIds: [],
            addressTransformIds: [],
          },
          errors: [
            {
              code: "PLUGIN_LOAD_FAILED",
              technicalMessage: "Host dependency unavailable",
            },
          ],
        },
      ],
    }),
  );
  expect(screen.getByText(/Host dependency unavailable/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Reload on Host" }));
  await waitFor(() => expect(screen.getByText("Host: active")).toBeTruthy());
  expect(reloadHostPlugin).toHaveBeenCalledWith(manifestJson.id);
  expect(screen.queryByText(/Host dependency unavailable/)).toBeNull();
  expect(registry.isEnabled(manifestJson.id)).toBe(true);
});

describe("PluginManagerSection", () => {
  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      workspace: useAppStore.getState().workspace,
    });
  });
  it("shows the empty state when no plugins are registered", () => {
    setHostWithPlugin(new PluginRegistry());
    renderSection();
    expect(screen.getByText("No plugins installed.")).toBeTruthy();
  });

  it.each(["upload", "file"] as const)(
    "routes a JSON executable from %s to host verification and confirmation",
    async (pluginInstall) => {
      const text = JSON.stringify({
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest: manifestJson,
        resources: extensionResources("export function activate() {}"),
        integrity: {
          algorithm: "SHA-256",
          encoding: "utf-8",
          digest: "a".repeat(64),
        },
      });
      const previewPluginEntry = vi.fn(async () => ({
        ok: true as const,
        value: manifestJson,
      }));
      const installPluginEntry = vi.fn(async () => ({
        ok: true as const,
        value: manifestJson,
      }));
      const registry = new PluginRegistry();
      setHostWithPlugin(registry, {
        capabilities: {
          ...browserCaps,
          pluginInstall,
          executablePlugins: true,
        },
        previewPluginEntry,
        installPluginEntry,
        openTextFile: vi.fn(async () => ({
          ok: true as const,
          value: { content: text },
        })),
      });
      renderSection();
      if (pluginInstall === "upload") await pickManifestFile(text);
      else {
        fireEvent.click(screen.getByRole("button", { name: /Install Plugin/ }));
        await waitFor(() =>
          expect(screen.getAllByText("Install this plugin?").length).toBeGreaterThan(0),
        );
      }
      expect(previewPluginEntry).toHaveBeenCalledWith(text, "isolated", expect.any(AbortSignal));
      expect(installPluginEntry).not.toHaveBeenCalled();
      expect(registry.list()).toEqual([]);
      clickConfirmOk();
      await waitFor(() => expect(installPluginEntry).toHaveBeenCalledWith(text, "isolated"));
    },
  );

  it("installs a manifest-only JSON package without creating a runtime", async () => {
    const registry = new PluginRegistry();
    const previewPluginEntry = vi.fn();
    setHostWithPlugin(registry, { previewPluginEntry });
    renderSection();
    await pickManifestFile(
      JSON.stringify({
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest: manifestJson,
      }),
    );
    clickConfirmOk();
    await waitFor(() => expect(registry.list()).toHaveLength(1));
    expect(previewPluginEntry).not.toHaveBeenCalled();
    expect(registry.getResources(manifestJson.id)).toBeNull();
  });

  it("installs a bundle once, skipping already-installed plugins", async () => {
    const registry = new PluginRegistry();
    registry.register(manifestJson, { source: "installed" });
    const manifestOnly = {
      ...manifestJson,
      id: "bundle-b",
      name: "Bundle B",
      permissions: [],
      contributes: { panels: [] },
    };
    const executableManifest = {
      ...manifestJson,
      id: "bundle-c",
      name: "Bundle C",
      executionRequirements: {
        version: 0 as const,
        requiredExecution: "same-process" as const,
        reason: "Registers a synchronous codec.",
      },
    };
    const executablePackage = {
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest: executableManifest,
      resources: extensionResources("export function activate() {}"),
      integrity: {
        algorithm: "SHA-256",
        encoding: "utf-8",
        digest: "a".repeat(64),
      },
    };
    const previewPluginEntry = vi.fn(async (text: string) => ({
      ok: true as const,
      value: JSON.parse(text).manifest,
    }));
    const installPluginEntry = vi.fn(async (_text: string, _mode: string) => ({
      ok: true as const,
      value: executableManifest,
    }));
    setHostWithPlugin(registry, {
      capabilities: { ...browserCaps, executablePlugins: true },
      previewPluginEntry,
      installPluginEntry,
    });
    renderSection();
    const input = screen.getByTestId("plugin-manifest-file-input") as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [
          new File(
            [
              JSON.stringify({
                format: "mamep-plugin-bundle",
                schemaVersion: 0,
                plugins: [
                  {
                    format: "mamep-plugin",
                    schemaVersion: 0,
                    manifest: manifestJson,
                  },
                  {
                    format: "mamep-plugin",
                    schemaVersion: 0,
                    manifest: manifestOnly,
                  },
                  executablePackage,
                ],
              }),
            ],
            "bundle.json",
            { type: "application/json" },
          ),
        ],
      },
    });
    await waitFor(() =>
      expect(screen.getAllByText("Install 2 plugins?").length).toBeGreaterThan(0),
    );
    expect(previewPluginEntry).toHaveBeenCalledTimes(1);
    expect(installPluginEntry).not.toHaveBeenCalled();
    clickConfirmOk();
    await waitFor(() => expect(installPluginEntry).toHaveBeenCalledTimes(1));
    expect(previewPluginEntry).toHaveBeenCalledTimes(2);
    const call = installPluginEntry.mock.calls[0];
    expect(call).toBeDefined();
    if (call === undefined) return;
    const [installedText, installedMode] = call;
    expect(JSON.parse(installedText).manifest.id).toBe("bundle-c");
    expect(installedMode).toBe("same-process");
    await waitFor(() =>
      expect(registry.list().some((plugin) => plugin.id === "bundle-b")).toBe(true),
    );
    expect(registry.list().some((plugin) => plugin.id === manifestJson.id)).toBe(true);
  });

  it("rejects a bundle before confirmation when an executable fails preview", async () => {
    const registry = new PluginRegistry();
    const previewPluginEntry = vi.fn(async () => pluginEntryUnavailable());
    const installPluginEntry = vi.fn();
    setHostWithPlugin(registry, {
      capabilities: { ...browserCaps, executablePlugins: true },
      previewPluginEntry,
      installPluginEntry,
    });
    renderSection();
    const executableManifest = {
      ...manifestJson,
      id: "bundle-failed",
      name: "Bundle Failed",
      executionRequirements: {
        version: 0 as const,
        requiredExecution: "same-process" as const,
      },
    };
    const input = screen.getByTestId("plugin-manifest-file-input") as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [
          new File(
            [
              JSON.stringify({
                format: "mamep-plugin-bundle",
                schemaVersion: 0,
                plugins: [
                  {
                    format: "mamep-plugin",
                    schemaVersion: 0,
                    manifest: executableManifest,
                    resources: extensionResources("export function activate() {}"),
                    integrity: {
                      algorithm: "SHA-256",
                      encoding: "utf-8",
                      digest: "a".repeat(64),
                    },
                  },
                ],
              }),
            ],
            "bundle.json",
            { type: "application/json" },
          ),
        ],
      },
    });
    await waitFor(() => expect(previewPluginEntry).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Install 1 plugins?")).toBeNull();
    expect(installPluginEntry).not.toHaveBeenCalled();
    expect(registry.list()).toHaveLength(0);
  });

  it("renders author, platform capability and permission labels", () => {
    const registry = new PluginRegistry();
    registry.register({
      id: "fixture-panel",
      name: "Fixture Panel",
      version: "1.0.0",
      apiVersion: "0.0",
      description: "A built-in UI-safe example plugin.",
      author: "Mamep2026 Team",
      platform: { web: true, node: false },
      permissions: ["ui-contribution"],
      contributes: { panels: [] },
    });
    setHostWithPlugin(registry);
    renderSection();

    expect(screen.getByText("Author: Mamep2026 Team")).toBeTruthy();
    // 平台能力：Web/Node 双 Tag。
    expect(screen.getByText("Web", { exact: true })).toBeTruthy();
    expect(screen.getByText("Node", { exact: true })).toBeTruthy();
    // 权限：ui-contribution → 人类可读标签。
    expect(screen.getByText("UI Contribution")).toBeTruthy();
  });

  it("degrades gracefully when author and permissions are absent", () => {
    const registry = new PluginRegistry();
    registry.register({
      id: "minimal",
      name: "Minimal",
      version: "0.1.0",
      apiVersion: "0.0",
      description: "No author, no permissions.",
      platform: { web: true, node: false },
      permissions: [],
      contributes: { panels: [] },
    });
    setHostWithPlugin(registry);
    renderSection();

    // 作者缺失 → 占位符「—」。
    expect(screen.getByText("Author: —")).toBeTruthy();
    // 权限为空 → 不渲染权限区。
    expect(screen.queryByText(/Permissions/)).toBeNull();
    // 平台 Tag 仍渲染。
    expect(screen.getByText("Web", { exact: true })).toBeTruthy();
  });

  it("marks user-installed plugins with an Installed tag (builtin without)", () => {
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

    // 用户安装插件行包含「Installed」标签；内置插件行不含。
    const installedRow = screen.getByText("User Plugin").closest(".ant-listy-item");
    expect(installedRow?.textContent).toContain("Installed");
    const builtinRow = screen.getByText("Builtin Plugin").closest(".ant-listy-item");
    expect(builtinRow?.textContent).not.toContain("Installed");
  });
});
