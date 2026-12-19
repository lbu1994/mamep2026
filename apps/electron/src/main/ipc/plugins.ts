import { reconcileStoredDeviceGrants } from "@mamep2026/platform-node/device-tool-access";
import {
  type HostDebugState,
  type HostErrorMessage,
  type HostRequestMessage,
  type HostResponseMessage,
} from "@mamep2026/platform-api";
import { PLUGIN_RUNTIME_NOT_AVAILABLE } from "@mamep2026/plugin-api/host";
import { type IpcDeps, sessionResult, errorEnvelope, okResponse } from "./responses";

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
      // 插件存储：返回已安装插件清单 + 启用状态（无文件 = 空数组）。
      return sessionResult(message, () => deps.pluginStore.load());
    case "plugin-store-save": {
      reconcileStoredDeviceGrants(deps.pluginStore, message.payload.data);
      deps.session.getSession?.()?.revalidateDeviceTransfer();
      // 插件存储：载荷为结构化插件存储数据，主进程校验后原子落盘。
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
      // 开发/测试探针（Playwright Electron E2E 用）：打包构建禁用。
      if (deps.isPackaged()) {
        return errorEnvelope(
          message.messageId,
          "DEBUG_PROBE_DISABLED",
          "debug probe is disabled in packaged builds",
        );
      }
      return okResponse(message, {
        platform: "electron",
        appVersion: deps.appVersion(),
        packaged: deps.isPackaged(),
        windowCount: deps.windowCount(),
        connectionState: deps.connectionState(),
        uptimeMs: deps.uptimeMs(),
      } satisfies HostDebugState);
    case "debug:fake-tcp-drop":
      // dev/e2e 探针（自动重连）：Electron 的假 TCP 设备在测试进程内
      // （Playwright net server），不驻留主进程，故恒返回 dropped:false。
      return okResponse(message, { dropped: false });
  }
}
