import { reconcileStoredDeviceGrants } from "@mamep2026/platform-node/device-tool-access";
import {
  type HostErrorMessage,
  type HostRequestMessage,
  type HostResponseMessage,
  type VscodeHostDebugState,
} from "@mamep2026/platform-api";
import { PLUGIN_RUNTIME_NOT_AVAILABLE } from "@mamep2026/plugin-api/host";
import { type IpcDeps, errorEnvelope, okResponse, sessionResult } from "./responses";

type PluginRequest = Extract<
  HostRequestMessage,
  {
    kind:
      | "plugin-store-load"
      | "plugin-store-save"
      | "plugin-store-recovery"
      | "plugin-host-state"
      | "plugin-host-reload"
      | "plugin-runtime-load"
      | "plugin-runtime-unload"
      | "plugin-rpc"
      | "plugin-contribution-query";
  }
>;

export async function handlePlugins(
  message: PluginRequest,
  deps: IpcDeps,
): Promise<HostResponseMessage | HostErrorMessage> {
  switch (message.kind) {
    case "plugin-store-load":
      // Read metadata and source files through the Extension Host store.
      return sessionResult(message, () => deps.pluginStore.load());
    case "plugin-store-save": {
      reconcileStoredDeviceGrants(deps.pluginStore, message.payload.data);
      deps.session.getSession?.()?.revalidateDeviceTransfer();
      // Validate the full snapshot before publishing source files and metadata.
      return sessionResult(message, async () => {
        const saved = await deps.pluginStore.save(message.payload.data);
        if (saved.ok) reconcileStoredDeviceGrants(deps.pluginStore, message.payload.data);
        deps.session.getSession?.()?.revalidateDeviceTransfer();
        if (saved.ok) await deps.onPluginStoreSaved?.();
        return saved;
      });
    }
    case "plugin-store-recovery": {
      const { action } = message.payload;
      const inspect = deps.pluginStore.inspectUnsupported;
      const cleanup = deps.pluginStore.cleanupUnsupported;
      if (action === "inspect") {
        if (inspect === undefined)
          return errorEnvelope(
            message.messageId,
            "PLUGIN_STORE_RECOVERY_UNAVAILABLE",
            "plugin store recovery is unavailable",
            "plugin",
            "errors.pluginStoreError",
          );
        return sessionResult(message, async () => {
          const result = await inspect.call(deps.pluginStore);
          if (!result.ok) return result;
          return { ok: true as const, value: { unsupported: [...result.value] } };
        });
      }
      if (cleanup === undefined)
        return errorEnvelope(
          message.messageId,
          "PLUGIN_STORE_RECOVERY_UNAVAILABLE",
          "plugin store recovery is unavailable",
          "plugin",
          "errors.pluginStoreError",
        );
      return sessionResult(message, async () => {
        const result = await cleanup.call(deps.pluginStore);
        if (!result.ok) return result;
        deps.session.getSession?.()?.revalidateDeviceTransfer();
        await deps.onPluginStoreSaved?.();
        return { ok: true as const, value: { removed: result.value.removed } };
      });
    }
    case "plugin-host-state":
    case "plugin-host-reload": {
      const query = deps.hostPluginState;
      const reload = deps.reloadHostPlugin;
      const operation =
        message.kind === "plugin-host-state"
          ? query && (() => query(message.payload.check))
          : reload === undefined
            ? undefined
            : () => reload(message.payload.pluginId);
      if (operation === undefined)
        return errorEnvelope(
          message.messageId,
          PLUGIN_RUNTIME_NOT_AVAILABLE,
          "host plugin state is unavailable",
          "plugin",
          "errors.pluginRuntimeNotAvailable",
        );
      return sessionResult(message, async () => ({
        ok: true as const,
        value: await operation(),
      }));
    }
    case "plugin-runtime-load":
    case "plugin-runtime-unload":
    case "plugin-rpc":
    case "plugin-contribution-query":
      // 插件运行时桥保留请求/响应契约；当前宿主在本入口返回
      // PLUGIN_RUNTIME_NOT_AVAILABLE 能力错误。
      return errorEnvelope(
        message.messageId,
        PLUGIN_RUNTIME_NOT_AVAILABLE,
        `plugin runtime is not available in this build (kind=${message.kind})`,
        "plugin",
        "errors.pluginRuntimeNotAvailable",
      );
  }
}

export async function handleDebug(
  message: Extract<HostRequestMessage, { kind: "debug:get-state" | "debug:fake-tcp-drop" }>,
  deps: IpcDeps,
): Promise<HostResponseMessage | HostErrorMessage> {
  switch (message.kind) {
    case "debug:get-state":
      // 开发/测试探针（e2e 用）：生产构建禁用。
      if (!deps.isDev()) {
        return errorEnvelope(
          message.messageId,
          "DEBUG_PROBE_DISABLED",
          "debug probe is disabled in production",
        );
      }
      return okResponse(message, {
        platform: "vscode",
        appVersion: deps.appVersion(),
        colorTheme: deps.colorTheme(),
        capabilities: deps.capabilities(),
        sessionStats: deps.sessionStats(),
      } satisfies VscodeHostDebugState);
    case "debug:fake-tcp-drop":
      // 开发/测试探针（e2e 自动重连用）：生产构建禁用。
      if (!deps.isDev()) {
        return errorEnvelope(
          message.messageId,
          "DEBUG_PROBE_DISABLED",
          "debug probe is disabled in production",
        );
      }
      return okResponse(message, { dropped: deps.dropFakeTcpClients() });
  }
}
