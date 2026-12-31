import { SimulationLauncher } from "./SimulationLauncher";
import { useDevices } from "../devices/state";
import { AppearanceSettings } from "./AppearanceSettings";
/** 应用设置按需加载。通用、插件与帮助共用一个模态框，偏好设置即时生效。 */
import {
  lazy,
  Suspense,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import type { Contribution } from "@mamep2026/plugin-api/host";
import type { DocumentationContribution } from "../help/documentation-markdown";
import { useTranslation } from "react-i18next";
import { ClearOutlined, DownloadOutlined, UndoOutlined } from "@ant-design/icons";
import Button from "antd/es/button";
import Divider from "antd/es/divider";
import Modal from "antd/es/modal";
import Popconfirm from "antd/es/popconfirm";
import Segmented from "antd/es/segmented";
import Select from "antd/es/select";
import Space from "antd/es/space";
import Switch from "antd/es/switch";
import Tabs from "antd/es/tabs";
import Typography from "antd/es/typography";
import type { AppHost } from "../../host/host";
import { useAppStore } from "../../state/app-store";
import type {
  FieldPerformanceNetworkProfile,
  FieldPerformanceSettings,
} from "./local-performance-settings";
import { usePluginContributions } from "../plugin/use-contributions";
import { PageLauncher } from "../plugin/plugin-contributions";
import type { PageContribution } from "@mamep2026/plugin-api/host";
import { WorkspaceFileActions } from "../workspace/WorkspaceFileActions";

let pluginManagerModule:
  Promise<typeof import("../plugin/PluginManagerSection")> | undefined;

function loadPluginManagerSection(): Promise<
  typeof import("../plugin/PluginManagerSection")
> {
  pluginManagerModule ??= import("../plugin/PluginManagerSection");
  return pluginManagerModule;
}

const HelpTabs = lazy(() =>
  import("../help/HelpDrawer").then((module) => ({ default: module.HelpTabs })),
);

const PluginManagerSection = lazy(() =>
  loadPluginManagerSection().then((module) => ({
    default: module.PluginManagerSection,
  })),
);

/** 设置中的危险操作优先聚焦取消；退出确认后继续在原按钮操作。 */
function SettingsConfirmation(props: ComponentProps<typeof Popconfirm>) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLSpanElement>(null);
  return (
    <span
      ref={trigger}
      onKeyDownCapture={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <Popconfirm
        {...props}
        open={open}
        destroyOnHidden
        onOpenChange={setOpen}
        getPopupContainer={(button) => button.parentElement ?? button}
        cancelButtonProps={{ autoFocus: true }}
        afterOpenChange={(visible) => {
          if (!visible) trigger.current?.querySelector("button")?.focus();
        }}
      />
    </span>
  );
}

export function SettingsDrawer({
  host,
  documentationContributions = [],
  performanceSettings,
  showPerformanceSettings = false,
}: {
  host: AppHost | null;
  documentationContributions?: readonly Contribution<DocumentationContribution>[];
  performanceSettings?: FieldPerformanceSettings | undefined;
  /** Visibility does not enable, disable, or clear sampling. */
  showPerformanceSettings?: boolean;
}): React.ReactNode {
  const { t } = useTranslation();
  const open = useAppStore((s) => s.settingsModalOpen);
  const helpOpen = useAppStore((s) => s.helpModalOpen);
  const setHelpOpen = useAppStore((s) => s.setHelpModalOpen);
  const [settingsPage,setSettingsPage]=useSettingsPage(open);
  const setOpen = useAppStore((s) => s.setSettingsModalOpen);
  // Plugin settings pages load only after an explicit open.
  const settingsContributions = usePluginContributions<PageContribution>(
    host,
    "settingsPages",
  );

  const performanceTab = showPerformanceSettings && performanceSettings && (
    <div
      className="local-performance-settings"
      data-testid="local-performance-settings"
    >
      <Divider titlePlacement="left" plain>
        {t("settings.fieldPerformanceTitle")}
      </Divider>
      <div className="settings-field">
        <Typography.Text>
          {t("settings.fieldPerformanceEnable")}
        </Typography.Text>
        <Switch
          aria-label={t("settings.fieldPerformanceEnable")}
          checked={performanceSettings.enabled}
          onChange={performanceSettings.setEnabled}
        />
      </div>
      <Typography.Paragraph type="secondary">
        {t("settings.fieldPerformanceHint")}
      </Typography.Paragraph>
      <div className="settings-field">
        <Typography.Text>{t("settings.fieldPerformanceCache")}</Typography.Text>
        <Segmented
          aria-label={t("settings.fieldPerformanceCache")}
          value={performanceSettings.cacheMode}
          onChange={(value) =>
            performanceSettings.setCacheMode(value as "cold" | "warm")
          }
          options={[
            {
              value: "cold",
              label: t("settings.fieldPerformanceCold"),
              title: "",
            },
            {
              value: "warm",
              label: t("settings.fieldPerformanceWarm"),
              title: "",
            },
          ]}
        />
      </div>
      <div className="settings-field">
        <Typography.Text>{t("settings.fieldPerformanceZoom")}</Typography.Text>
        <Select
          aria-label={t("settings.fieldPerformanceZoom")}
          title=""
          value={performanceSettings.zoomPercent}
          onChange={(value) => performanceSettings.setZoomPercent(value)}
          options={[100, 125, 150].map((value) => ({
            value,
            label: `${value}%`,
          }))}
        />
      </div>
      <div className="settings-field">
        <Typography.Text>
          {t("settings.fieldPerformanceNetwork")}
        </Typography.Text>
        <Select
          aria-label={t("settings.fieldPerformanceNetwork")}
          title=""
          value={performanceSettings.networkProfile}
          onChange={(value) =>
            performanceSettings.setNetworkProfile(
              value as FieldPerformanceNetworkProfile,
            )
          }
          options={[
            {
              value: "local",
              label: t("settings.fieldPerformanceNetworkLocal"),
            },
            {
              value: "wifi",
              label: t("settings.fieldPerformanceNetworkWifi"),
            },
            {
              value: "fast-4g",
              label: t("settings.fieldPerformanceNetworkFast4g"),
            },
            {
              value: "slow-4g",
              label: t("settings.fieldPerformanceNetworkSlow4g"),
            },
            {
              value: "3g",
              label: t("settings.fieldPerformanceNetwork3g"),
            },
          ]}
        />
      </div>
      <Space wrap>
        <Button
          size="small"
          disabled={performanceSettings.sessionCount === 0}
          icon={<DownloadOutlined aria-hidden="true" />}
          onClick={performanceSettings.exportReport}
        >
          {t("settings.fieldPerformanceExport")}
        </Button>
        <SettingsConfirmation
          title={t("settings.fieldPerformanceClearConfirmTitle")}
          description={t("settings.fieldPerformanceClearConfirmContent")}
          okText={t("settings.fieldPerformanceClearOk")}
          cancelText={t("connection.cancel")}
          okButtonProps={{ danger: true }}
          disabled={performanceSettings.sessionCount === 0}
          onConfirm={performanceSettings.clearSessions}
        >
          <Button
            danger
            size="small"
            icon={<ClearOutlined aria-hidden="true" />}
            disabled={performanceSettings.sessionCount === 0}
          >
            {t("settings.fieldPerformanceClear")}
          </Button>
        </SettingsConfirmation>
      </Space>
      <Typography.Text type="secondary">
        {t("settings.fieldPerformanceSessionCount", {
          count: performanceSettings.sessionCount,
        })}
      </Typography.Text>
    </div>
  );

  // 插件页签（入口整合）：插件管理区块（安装/启停/卸载/恢复）
  // + 插件 settings 贡献分区。
  const pluginsTab = (
    <div className="settings-plugins">
      <Suspense
        fallback={
          <Typography.Text type="secondary">{t("app.loading")}</Typography.Text>
        }
      >
        <PluginManagerSection active={open} />
      </Suspense>
      {settingsContributions.length > 0 && (
        <div className="plugin-settings" data-testid="plugin-settings">
          {host &&
            open &&
            settingsContributions.map(({ payload, pluginId }) => (
              <PageLauncher
                key={pluginId + ":" + payload.id}
                settings
                active={!helpOpen && settingsPage === "plugins"}
                host={host}
                page={payload}
                pluginId={pluginId}
              />
            ))}
        </div>
      )}
    </div>
  );

  return (
    <Modal
      title={t("settings.title")}
      centered
      width={helpOpen ? 880 : 560}
      open={open}
      onCancel={() => setOpen(false)}
      footer={null}
      rootClassName="settings-overlay"
      className={helpOpen ? "settings-dialog settings-modal help-modal" : "settings-dialog settings-modal"}
    >
      <Tabs
        className="settings-modal__tabs"
        tabBarGutter={0}
        activeKey={helpOpen ? "help" : settingsPage}
        onChange={(key) => {
          setHelpOpen(key === "help");
          if (key !== "help") setSettingsPage(key);
        }}
        items={[
          {
            key: "appearance",
            label: t("settings.appearance"),
            children: <AppearanceSettings host={host} />,
          },
          {
            key: "workspace",
            label: t("help.tabWorkspace"),
            children: <WorkspaceSettings host={host} />,
          },
          ...(host?.simulation ? [] : [{
            key: "plugins",
            label: (
              <span
                onPointerEnter={() => void loadPluginManagerSection()}
                onFocus={() => void loadPluginManagerSection()}
              >
                {t("settings.tabPlugins")}
              </span>
            ),
            children: pluginsTab,
          }]),
          ...(performanceTab
            ? [
                {
                  key: "performance",
                  label: t("settings.performance"),
                  children: performanceTab,
                },
              ]
            : []),
          {
            key: "help",
            label: t("topbar.help"),
            children: (
              <Suspense
                fallback={<Typography.Text>{t("app.loading")}</Typography.Text>}
              >
                <HelpTabs
                  documentationContributions={documentationContributions}
                />
              </Suspense>
            ),
          },
          {
            key: "about",
            label: t("help.tabAbout"),
            children: (
              <div className="settings-about">
                <h3>
                  {host ? t(`settings.edition.${host.platform}`) : "Mamep2026"}
                </h3>
                {host && (
                  <p>
                    {t("settings.version")} <span>{host.appVersion}</span>
                  </p>
                )}
              </div>
            ),
          },
        ]}
      />
    </Modal>
  );
}

function useSettingsPage(open: boolean) {
  const [page, setPage] = useState("appearance");
  const plugins = useDevices((s) => s.pluginSettings);
  const settingsPage = open && plugins ? "plugins" : page;
  function setSettingsPage(value: string) {
    useDevices.setState({ pluginSettings: false });
    setPage(value);
  }
  return [settingsPage, setSettingsPage] as const;
}

function WorkspaceSettings({ host }: { host: AppHost | null }) {
  const { t } = useTranslation();
  const setWorkspace = useAppStore((s) => s.setWorkspace);
  const appendMessage = useAppStore((s) => s.appendMessage);
  const handleResetWorkspace = (): void => {
    if (host === null || host === undefined) return;
    void host.resetWorkspace().then((result) => {
      if (result.ok) {
        // Publish the reset workspace with all core types in one update.
        setWorkspace(result.value);
        useAppStore
          .getState()
          .setWorkspaceRecovery(host.getWorkspaceRecoveryInfo());
        appendMessage({
          timestamp: Date.now(),
          level: "info",
          messageKey: "messages.workspaceReset",
          detail: null,
        });
      } else {
        appendMessage({
          timestamp: Date.now(),
          level: "error",
          messageKey: "messages.resetFailed",
          params: { detail: result.error.code },
          detail: result.error.code,
        });
      }
    });
  };

  return (
    <div className="settings-fields">
      {host?.openSimulation && <SimulationLauncher host={host} />}
      <WorkspaceFileActions />
      <div className="settings-field">
        <span>{t("settings.restoreDefaults")}</span>
        <SettingsConfirmation
          title={t("settings.resetConfirmTitle")}
          description={t("settings.resetConfirmContent")}
          okText={t("settings.resetOk")}
          cancelText={t("connection.cancel")}
          okButtonProps={{ danger: true }}
          onConfirm={() => void handleResetWorkspace()}
        >
          <Button danger icon={<UndoOutlined aria-hidden="true" />}>
            {t("settings.resetWorkspace")}
          </Button>
        </SettingsConfirmation>
      </div>
    </div>
  );
}
