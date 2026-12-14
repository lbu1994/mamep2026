import i18next from "i18next";
import type { PluginRegistry } from "@mamep2026/plugin-api/host";

/** Each plugin owns one namespace; retiring an activation removes its resources. */
export function bindPluginTranslations(registry: PluginRegistry): () => void {
  const active = new Map<string, object>();
  const clear = (id: string) => {
    for (const language of ["en-US", "zh-CN"])
      i18next.removeResourceBundle(
        language,
        `plugin-${encodeURIComponent(id)}`,
      );
    active.delete(id);
  };
  const refresh = () => {
    const next = new Map(
      registry
        .list()
        .filter(
          (plugin) => plugin.translations && registry.isEnabled(plugin.id),
        )
        .map((plugin) => [plugin.id, plugin.translations]),
    );
    for (const [id, previous] of active)
      if (next.get(id) !== previous) clear(id);
    for (const [id, translations] of next) {
      if (!translations || active.has(id)) continue;
      for (const [language, resources] of Object.entries(translations))
        i18next.addResourceBundle(
          language,
          `plugin-${encodeURIComponent(id)}`,
          resources,
        );
      active.set(id, translations);
    }
  };
  refresh();
  const unsubscribe = registry.subscribe(refresh);
  return () => {
    unsubscribe();
    for (const id of active.keys()) clear(id);
  };
}
