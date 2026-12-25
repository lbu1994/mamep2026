import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { App as AntApp } from "antd";
import { useAppStore } from "../../../state/app-store";
import { usePluginSource } from "./usePluginSource";
import { useBundleInstall } from "./useBundleInstall";
import { usePluginBundle } from "./usePluginBundle";
import { useManifestInstall } from "./useManifestInstall";
import { usePluginFile } from "./usePluginFile";
import { useManagerCleanup } from "./useManagerCleanup";
import { usePluginDetails } from "./usePluginDetails";
import { usePluginActions } from "./usePluginActions";

export function useManagerState(active: boolean) {
  const { t } = useTranslation();
  const { message, modal } = AntApp.useApp();
  const host = useAppStore((s) => s.host);
  const registry = host?.pluginRegistry ?? null;
  useSyncExternalStore(
    (listener) => registry?.subscribe(listener) ?? (() => {}),
    () => registry?.getVersion() ?? 0,
  );
  const [reloading, setReloading] = useState<string | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [, forceRender] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeHostRef = useRef<typeof host>(null);
  const installationRef = useRef<{
    controller: AbortController;
    destroy?: () => void;
  } | null>(null);

  // Closing settings or replacing the host cancels loading and removes its dialog.
  useEffect(() => {
    activeHostRef.current = active ? host : null;
    return () => {
      activeHostRef.current = null;
      const installation = installationRef.current;
      installationRef.current = null;
      installation?.controller.abort();
      installation?.destroy?.();
    };
  }, [active, host]);

  const plugins = registry?.list() ?? [];
  const loadErrors = registry?.getLoadErrors() ?? [];
  const { i18n } = useTranslation();
  const unsupported = registry?.getUnsupportedStoredPlugins() ?? [];
  const hostError = registry?.getHostError();

  return {
    active,
    plugins,
    t,
    unsupported,
    cleaning,
    host,
    fileInputRef,
    hostError,
    loadErrors,
    registry,
    activeHostRef,
    message,
    installationRef,
    modal,
    forceRender,
    setCleaning,
    i18n,
    reloading,
    setReloading,
  };
}

export function usePluginManager(active: boolean) {
  const managerStateModel = useManagerState(active);
  const pluginSourceModel = usePluginSource(managerStateModel);
  const bundleInstallModel = useBundleInstall(managerStateModel);
  const pluginBundleModel = usePluginBundle(managerStateModel, bundleInstallModel);
  const manifestInstallModel = useManifestInstall(managerStateModel);
  const pluginFileModel = usePluginFile(
    managerStateModel,
    pluginBundleModel,
    pluginSourceModel,
    manifestInstallModel,
  );
  const managerCleanupModel = useManagerCleanup(managerStateModel);
  const pluginDetailsModel = usePluginDetails(managerStateModel);
  const pluginActionsModel = usePluginActions(
    managerStateModel,
    pluginSourceModel,
    managerCleanupModel,
  );
  return {
    managerStateModel,
    managerCleanupModel,
    pluginFileModel,
    pluginDetailsModel,
    pluginActionsModel,
  };
}
