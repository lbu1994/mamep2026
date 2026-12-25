import {
  isDeviceOnly,
  getRequiredPluginExecution,
  type PluginBundle,
} from "@mamep2026/plugin-api/host";
import type { useManagerState } from "./usePluginManager";
import type { useBundleInstall } from "./useBundleInstall";

export function usePluginBundle(
  managerStateModel: ReturnType<typeof useManagerState>,
  bundleInstallModel: ReturnType<typeof useBundleInstall>,
) {
  const { registry, host, activeHostRef, message, t, installationRef, modal } = managerStateModel;
  const { bundleSummary, installBundle } = bundleInstallModel;
  /** Show one authorization for every missing package, then install them in order. */
  const handlePluginBundle = async (bundle: PluginBundle): Promise<void> => {
    if (registry === null || host === null || activeHostRef.current !== host) return;
    const installed = new Set(registry.list().map((plugin) => plugin.id));
    const pending = bundle.plugins.filter((plugin) => !installed.has(plugin.manifest.id));
    const skipped = bundle.plugins.length - pending.length;
    if (pending.length === 0) {
      message.info(t("plugins.bundleInstallNone", { total: bundle.plugins.length }));
      return;
    }
    const executable = pending.filter(
      (plugin) => plugin.resources !== undefined,
    );
    if (
      executable.some((p) => !isDeviceOnly(p.manifest, p.resources)) &&
      !host.capabilities.executablePlugins
    ) {
      message.error(t("plugins.executableUnsupported"));
      return;
    }
    for (const plugin of pending) {
      const supported = registry.checkExecutionSupport(plugin.manifest);
      if (!supported.ok) {
        message.error(t(supported.error.userMessageKey));
        return;
      }
    }

    installationRef.current?.controller.abort();
    installationRef.current?.destroy?.();
    const installation: NonNullable<typeof installationRef.current> = {
      controller: new AbortController(),
    };
    installationRef.current = installation;
    const { signal } = installation.controller;
    const clearInstallation = () => {
      if (installationRef.current === installation) installationRef.current = null;
    };

    // Verify every executable package before the user authorizes the bundle.
    for (const plugin of executable) {
      const preview = await host.previewPluginEntry(
        JSON.stringify(plugin),
        getRequiredPluginExecution(plugin.manifest),
        signal,
      );
      if (signal.aborted || activeHostRef.current !== host) {
        clearInstallation();
        return;
      }
      if (!preview.ok) {
        message.error(t(preview.error.userMessageKey));
        clearInstallation();
        return;
      }
    }

    const details = new Map<string, React.ReactNode>();
    for (const plugin of pending) {
      if (!plugin.manifest.contributes.deviceDescriptions) continue;
      try {
        const { prepareInstall } = await import("../../devices/install");
        details.set(
          plugin.manifest.id,
          prepareInstall(
            plugin.manifest,
            JSON.stringify(plugin),
            plugin.resources,
          ).content,
        );
      } catch (e) {
        message.error(String(e));
        return;
      }
    }
    if (signal.aborted) return;
    const sameProcessCount = pending.filter(
      (plugin) => getRequiredPluginExecution(plugin.manifest) === "same-process",
    ).length;
    const requiresSameProcess = sameProcessCount > 0;
    const dialog = modal.confirm({
      centered: true,
      width: 740,
      className: requiresSameProcess ? "plugin-install plugin-execution-confirm" : "plugin-install",
      title: t("plugins.bundleInstallConfirmTitle", {
        total: pending.length,
      }),
      content: bundleSummary(pending, skipped, sameProcessCount, details),
      okText: t(
        requiresSameProcess ? "plugins.bundleAuthorizeSameProcess" : "plugins.bundleInstallOk",
      ),
      cancelText: t("connection.cancel"),
      focusable: { autoFocusButton: "cancel" },
      okButtonProps: { danger: requiresSameProcess },
      onCancel: () => installation.controller.abort(),
      afterClose: () => {
        installation.controller.abort();
        clearInstallation();
      },
      onOk: installBundle(pending, skipped, signal),
    });
    installation.destroy = () => dialog.destroy();
  };

  return { handlePluginBundle };
}
