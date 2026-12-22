import { useEffect, useSyncExternalStore } from "react";
import { useAppStore } from "../../state/app-store";
import { useDevices, issue } from "./state";
export function DeviceBridge() {
  const installing = useDevices((s) => s.installing);
  const registry = useAppStore((s) => s.host?.pluginRegistry);
  const version = useSyncExternalStore(
    (cb) => registry?.subscribe(cb) ?? (() => {}),
    () => registry?.getVersion() ?? 0,
  );
  const bindings = useAppStore((s) =>
    s.workspace.sheets
      .filter((x) => x.device)
      .map((x) =>
        JSON.stringify([x.sheetId, x.type, x.addressLayout, x.device]),
      )
      .join("|"),
  );
  const workspaceId = useAppStore((s) => s.workspace.workspaceId);
  const language = useAppStore((s) => s.workspace.preferences.language);
  const resolver = useAppStore((s) => s.dataTypeResolver);
  useEffect(() => {
    let live = true;
    if (installing) return;
    if (registry?.getContributions("deviceDescriptions").length) {
      void import("./catalog")
        .then((m) => {
          if (live) m.connectDevices(true);
        })
        .catch((e) => {
          if (live)
            useDevices.setState({
              error: issue(e),
              entries: [],
              indexes: new Map(),
            });
        });
    } else if (useDevices.getState().entries.length)
      useDevices.setState({
        entries: [],
        indexes: new Map(),
        error: undefined,
      });
    return () => {
      live = false;
    };
  }, [registry, language, version, resolver, installing]);
  useEffect(() => {
    let live = true;
    if (installing) return;
    if (useDevices.getState().entries.length)
      void import("./catalog").then((m) => {
        if (live) m.connectDevices(false);
      });
    return () => {
      live = false;
    };
  }, [bindings, workspaceId, installing]);
  return null;
}
