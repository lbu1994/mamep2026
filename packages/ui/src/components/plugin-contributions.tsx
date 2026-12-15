import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PageContribution } from "@mamep2026/plugin-api/host";
import type { AppHost } from "../host";
import { useToolWindows } from "../plugin/tool-windows";
import { usePluginContributions } from "../plugin/use-contributions";
export type PanelContribution = PageContribution;
const Page = lazy(() =>
  import("./PluginPageHost").then((m) => ({ default: m.PluginPageHost })),
);
export function PageLauncher({
  host,
  page,
  pluginId,
  settings = false,
  active,
}: {
  host: AppHost;
  page: PageContribution;
  pluginId: string;
  settings?: boolean;
  active: boolean;
}) {
  const generation = useToolWindows((state) => state.generation);
  const [opened, setOpened] = useState<number | null>(null);
  const open = opened === generation;
  const { i18n } = useTranslation();
  const title =
    (i18n.language.startsWith("zh") && page.title["zh-CN"]) ||
    page.title["en-US"];
  return (
    <section>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpened(open ? null : generation)}
      >
        {title}
      </button>
      {open && (active || page.retention === "keep-alive") && (
        <div style={{ height: settings ? 360 : 240 }}>
          <Suspense fallback={null}>
            <Page
              host={host}
              pluginId={pluginId}
              page={page}
              settings={settings}
              isActive={active}
            />
          </Suspense>
        </div>
      )}
    </section>
  );
}
export function PluginPanels({
  host,
  active,
}: {
  host: AppHost | null;
  active: boolean;
}) {
  const panels = usePluginContributions<PageContribution[]>(host, "panels");
  return host && panels.length ? (
    <div className="plugin-panels" data-testid="plugin-panels">
      {panels.flatMap(({ pluginId, payload }) =>
        payload.map((page) => (
          <PageLauncher
            key={pluginId + ":" + page.id}
            host={host}
            page={page}
            pluginId={pluginId}
            active={active}
          />
        )),
      )}
    </div>
  ) : null;
}
