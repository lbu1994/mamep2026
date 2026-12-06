import {
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import Alert from "antd/es/alert";
import Badge from "antd/es/badge";
import Button from "antd/es/button";
import ConfigProvider from "antd/es/config-provider";
import Flex from "antd/es/flex";
import Input from "antd/es/input";
import InputNumber from "antd/es/input-number";
import Modal from "antd/es/modal";
import Segmented from "antd/es/segmented";
import Select from "antd/es/select";
import Switch from "antd/es/switch";
import Tag from "antd/es/tag";
import Typography from "antd/es/typography";
import {
  ApiOutlined,
  DisconnectOutlined,
  ReloadOutlined,
  UsbOutlined,
} from "@ant-design/icons";
import { useForm, Controller, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  defaultConfig,
  createDefaultRtuProfile,
  createDefaultTcpProfile,
  type RtuConnectionProfile,
  type TcpConnectionProfile,
} from "@mamep2026/domain";
import type { ConnectionState } from "@mamep2026/communication";
import {
  serialParameterSupport,
  type SerialPortOption,
} from "@mamep2026/platform-api";
import { getConnectionSupportError } from "../connection-support";
import { useAppStore } from "../app-store";
import { runConnect } from "../connection-actions";
import { usePluginContributions } from "../plugin/use-contributions";
import {
  protocolForSheetType,
  type TableTypeContribution,
} from "../plugin/plugin-registries";
import {
  extractPersistedSettings,
  profileToValues,
  RTU_TIMEOUT_OPTIONS,
  settingsSchema,
  toProfile,
  type ConnectionSettingsValues,
} from "./connection-settings-model";

/**
 * 连接状态 → Badge 语义色。
 * 模态框在 portal 中渲染，antd 组件自身 token 可靠；不沿用顶栏 STATE_DOT_COLOR
 * 的 var(--ant-*) 内联样式，避免 portal 内 CSS 变量解析失效。
 */
const STATE_BADGE_STATUS: Record<
  ConnectionState,
  "success" | "processing" | "warning" | "error" | "default"
> = {
  disconnected: "default",
  "selecting-device": "processing",
  connecting: "processing",
  connected: "success",
  disconnecting: "processing",
  "reconnect-waiting": "processing",
  reconnecting: "processing",
  interrupted: "warning",
  failed: "error",
};

/** 表单字段容器：连接设置在懒加载 chunk 内使用原生布局，避免把 antd Form/校验器带入共享包。 */
function ConnectionField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}): React.ReactNode {
  return (
    <div className="ant-form-item settings-field connection-settings__field">
      <div>
        {label}
        {hint && <small className="connection-settings__hint">{hint}</small>}
      </div>
      <div className="connection-settings__control">{children}</div>
    </div>
  );
}

function ConnectionNumber({
  invalid,
  ...input
}: ComponentProps<typeof InputNumber<number>> & {
  invalid: boolean;
}): ReactNode {
  const { t } = useTranslation();
  const errorId = useId();
  return (
    <>
      <InputNumber
        {...input}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        status={invalid ? "error" : ""}
      />
      {invalid && (
        <Typography.Text type="danger" id={errorId} role="alert">
          {t("connection.integerRange", { min: input.min, max: input.max })}
        </Typography.Text>
      )}
    </>
  );
}

export function ConnectionSettingsModal(): React.ReactNode {
  const { t } = useTranslation();
  const hostErrorId = useId();
  const open = useAppStore((s) => s.connectionModalOpen);
  const setOpen = useAppStore((s) => s.setConnectionModalOpen);
  const setConnectionSettings = useAppStore((s) => s.setConnectionSettings);
  const host = useAppStore((s) => s.host);
  const storedProfile = useAppStore((s) => s.workspace.connectionProfiles[0]);
  const activeSheetType = useAppStore(
    (s) =>
      s.workspace.sheets.find(
        (sheet) => sheet.sheetId === s.workspace.activeSheetId,
      )?.type ?? "holding-register",
  );
  const connectionState = useAppStore((s) => s.connectionState);
  // 会话内已选串口 / 端口 ID / 连接错误（Header Connect 直连：提升到 store 供 Header 判定/回退展示）。
  const selectedHandle = useAppStore((s) => s.selectedSerialHandle);
  const selectedPortId = useAppStore((s) => s.selectedSerialPortId);
  const connectError = useAppStore((s) => s.connectError);
  const setSerialSelection = useAppStore((s) => s.setSerialSelection);
  const setConnectError = useAppStore((s) => s.setConnectError);
  const pluginsReady = useAppStore((s) => s.pluginsReady);
  // 已连接判定语义与顶栏 connection-cluster 一致（仅 connected 视为已连接）。
  const connected = connectionState === "connected";
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  // enumerated 模式（Electron）：端口下拉框状态。
  const [portOptions, setPortOptions] = useState<SerialPortOption[]>([]);
  const [enumerating, setEnumerating] = useState(false);

  // 持久化的首个 profile（RTU 或 TCP）：作为对应协议表单的基础值。
  const profile = useMemo(
    () =>
      storedProfile !== undefined && storedProfile.protocol === "rtu"
        ? storedProfile
        : createDefaultRtuProfile(),
    [storedProfile],
  );
  const tcpBase = useMemo(
    () =>
      storedProfile !== undefined && storedProfile.protocol === "tcp"
        ? storedProfile
        : createDefaultTcpProfile(),
    [storedProfile],
  );
  const supportsTcp = host?.capabilities.modbusTcp ?? false;
  const supportsRtu = host?.capabilities.modbusRtu ?? true;
  // Preserve stored values even when the current platform cannot use them.
  const defaultProfile = storedProfile ?? (supportsRtu ? profile : tcpBase);
  const defaultValues = useMemo(
    () => profileToValues(defaultProfile),
    [defaultProfile],
  );
  // The initial open already has these values through useForm. Subsequent opens reset edits.
  const initialOpenDefaults = useRef(open ? defaultValues : null);
  const { control, handleSubmit, reset, getValues } =
    useForm<ConnectionSettingsValues>({
      resolver: zodResolver(settingsSchema),
      defaultValues,
    });
  const values = useWatch({ control });
  const protocol = values.protocol ?? defaultProfile.protocol;
  const serialSupport = serialParameterSupport[host?.platform ?? "browser"];
  const currentValues = { ...defaultValues, ...values };
  const supportError =
    host == null
      ? null
      : getConnectionSupportError(
          host,
          toProfile(currentValues, protocol === "tcp" ? tcpBase : profile),
        );

  const supportsSerial = host?.supportsWebSerial() ?? false;
  const isMock = host?.isMockMode ?? false;
  const serialPorts = host?.capabilities.serialPorts ?? "unsupported";
  const isEnumerated = serialPorts === "enumerated";
  // 浏览器兼容性（PRD §8.3 / §15.7）：检测失败时明确提示替代方案并禁用 CONNECT，
  // 禁止执行不可用的串口操作，但工作区仍可查看。
  const compat = host?.browserCompatibility ?? null;
  // 串口缺失只影响 RTU：平台仅支持 TCP 时（Android）不得因此禁用 CONNECT。
  const serialBlocked =
    !isMock && !supportsSerial && !isEnumerated && protocol === "rtu";

  // Android 串口连接使用活动表协议；桌面和浏览器在发起表请求时选择协议。
  const tableTypeContributions = usePluginContributions<TableTypeContribution>(
    host,
    "tableType",
  );
  const sheetProtocol = protocolForSheetType(
    activeSheetType,
    tableTypeContributions,
    host?.capabilities.protocolExtensions ?? [],
  );

  /** enumerated：枚举可用串口（打开弹窗 / 点击刷新时调用）；返回端口列表（供配置自动匹配）。 */
  const enumeratePorts = async (): Promise<SerialPortOption[]> => {
    if (host == null || !supportsRtu || protocol !== "rtu" || serialBlocked)
      return [];
    setEnumerating(true);
    try {
      const result = await host.enumerateSerialPorts();
      if (result.ok) {
        setPortOptions(result.value);
        setConnectError(null);
        return result.value;
      }
      return [];
    } finally {
      setEnumerating(false);
    }
  };

  const selectPort = async (portId?: string | null): Promise<void> => {
    if (host == null || !supportsRtu || protocol !== "rtu" || serialBlocked)
      return;
    const result = await host.selectSerialPort(portId ?? null);
    if (result.ok && result.value !== null) {
      setSerialSelection(result.value, portId ?? null);
      setConnectError(null);
    } else if (result.ok) {
      // 用户取消/未选择：清空当前选择。
      setSerialSelection(null, null);
    } else {
      setConnectError(
        `${t(result.error.userMessageKey)} (${result.error.technicalMessage})`,
      );
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    if (host === null || host === undefined || !pluginsReady) return;
    const error = getConnectionSupportError(
      host,
      toProfile(values, values.protocol === "tcp" ? tcpBase : profile),
    );
    if (error !== null || serialBlocked) return;
    // 需要选口（仅 RTU）：浏览器 picker（supportsSerial）或 enumerated 下拉（VSCode/Electron）均须先选。
    if (
      values.protocol !== "tcp" &&
      !isMock &&
      selectedHandle === null &&
      (supportsSerial || isEnumerated)
    ) {
      setConnectError(t("connection.selectDeviceFirst"));
      return;
    }
    setConnectError(null);
    setConnecting(true);
    try {
      const result = await runConnect(host, {
        protocol: values.protocol,
        profile:
          values.protocol === "tcp"
            ? (toProfile(values, tcpBase) as TcpConnectionProfile)
            : (toProfile(values, profile) as RtuConnectionProfile),
        sheetProtocol,
        handle: selectedHandle,
        isMock,
      });
      if (result.ok) {
        setOpen(false);
      } else {
        setConnectError(
          `${t(result.error.userMessageKey)} (${result.error.technicalMessage})`,
        );
      }
    } finally {
      setConnecting(false);
    }
  });

  const onDisconnect = async (): Promise<void> => {
    if (host === null || host === undefined) return;
    setConnectError(null);
    setDisconnecting(true);
    try {
      const result = await host.disconnect();
      if (!result.ok) {
        setConnectError(
          `${t(result.error.userMessageKey)} (${result.error.technicalMessage})`,
        );
      }
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <Modal
      className="settings-dialog connection-settings"
      rootClassName="settings-overlay"
      centered
      title={t("connection.title")}
      open={open}
      width={560}
      onCancel={() => setOpen(false)}
      afterOpenChange={(nextOpen) => {
        if (nextOpen) {
          // 每次打开：恢复上次持久化的连接设置（含端口参数/协议）；串口/端口选择保持待选。
          // 注意：不在弹窗打开时自动枚举——navigator.serial.requestPort() 必须在用户
          // 手势（点击下拉框/刷新按钮）中调用，否则抛 SecurityError（刷不出串口）。
          // 注意：此处不清 connectError——Header 直连失败会先写 error 再打开弹窗，
          // 清空会丢失回退展示；错误在关闭时清（下次正常打开时已是干净态）。
          if (initialOpenDefaults.current !== defaultValues)
            reset(defaultValues);
          initialOpenDefaults.current = null;
        } else {
          // 关闭（手动取消 / Connect 成功后自动关闭）时持久化连接设置（串口选择除外）。
          const values = getValues();
          setConnectionSettings(extractPersistedSettings(values));
          setConnectError(null);
          // enumerated：未完成选择就关闭 → 取消挂起的选择会话（避免 requestPort 悬挂）。
          if (isEnumerated && selectedPortId === null) {
            void host?.selectSerialPort(null).catch(() => undefined);
          }
        }
      }}
      footer={[
        <Button
          key="cancel"
          onClick={() => setOpen(false)}
        >
          {t("connection.cancel")}
        </Button>,
        <Button
          key="connect"
          type={connected ? "default" : "primary"}
          danger={connected}
          loading={connecting || disconnecting}
          disabled={
            !connected &&
            (serialBlocked || supportError !== null || !pluginsReady)
          }
          icon={connected ? <DisconnectOutlined /> : <ApiOutlined />}
          onClick={() => {
            if (connected) {
              void onDisconnect();
            } else {
              void onSubmit();
            }
          }}
        >
          {connected ? t("connection.disconnect") : t("connection.connect")}
        </Button>,
      ]}
    >
      {serialBlocked ? (
        <Typography.Paragraph type="warning">
          {t("connection.unsupportedWebSerial")}
          {compat?.issues.includes("insecure-context") === true ? (
            <>
              <br />
              {t("connection.unsupportedSecureContext")}
            </>
          ) : null}
          <br />
          {t("connection.unsupportedWebSerialHint")}
        </Typography.Paragraph>
      ) : null}
      <div>
        <Controller
          name="protocol"
          control={control}
          render={({ field }) => (
            <Segmented
              className="connection-settings__protocol"
              aria-label={t("connection.protocol")}
              block
              value={field.value}
              onChange={(value) => {
                if (
                  (value === "rtu" && supportsRtu) ||
                  (value === "tcp" && supportsTcp)
                )
                  field.onChange(value);
              }}
              options={[
                {
                  label: t("connection.protocolRtu"),
                  value: "rtu",
                  disabled: !supportsRtu,
                  ...(!supportsRtu && {
                    tooltip: t("connection.rtuUnavailable"),
                  }),
                  title: "",
                },
                {
                  label: t("connection.protocolTcp"),
                  value: "tcp",
                  disabled: !supportsTcp,
                  ...(!supportsTcp && {
                    tooltip: t(
                      host?.platform === "browser"
                        ? "connection.browserTcpUnavailable"
                        : "errors.tcpUnsupported",
                    ),
                  }),
                  title: "",
                },
              ]}
            />
          )}
        />
        {supportError !== null ? (
          <Alert
            type="warning"
            showIcon
            title={t(supportError.userMessageKey)}
            description={supportError.technicalMessage}
          />
        ) : null}
        {protocol === "rtu" ? (
          <ConfigProvider
            componentDisabled={
              !supportsRtu || protocol !== "rtu" || serialBlocked
            }
          >
            <section aria-label={t("connection.protocolRtu")}>
              <h3>{t("connection.target")}</h3>
              <div className="settings-fields">
                <ConnectionField label={t("connection.port")}>
                  {isMock ? (
                    <Tag>{t("connection.portMock")}</Tag>
                  ) : isEnumerated ? (
                    <Flex gap={8} align="center">
                      <Select
                        aria-label={t("connection.port")}
                        style={{ flex: 1, minWidth: 0 }}
                        placeholder={t("connection.portSelectPlaceholder")}
                        loading={enumerating}
                        value={selectedPortId ?? undefined}
                        // 用户点开下拉框即枚举（用户手势，满足 requestPort 的权限要求）。
                        // 注：antd v6 用 onOpenChange（onDropdownVisibleChange 已弃用）。
                        onOpenChange={(open) => {
                          if (open) void enumeratePorts();
                        }}
                        notFoundContent={
                          <Flex
                            vertical
                            align="center"
                            gap={4}
                            style={{ padding: "8px 0" }}
                          >
                            <Typography.Text type="secondary">
                              {t("connection.portEmpty")}
                            </Typography.Text>
                            <Button
                              size="small"
                              icon={<ReloadOutlined />}
                              onClick={() => void enumeratePorts()}
                            >
                              {t("connection.portRefresh")}
                            </Button>
                          </Flex>
                        }
                        options={portOptions.map((p) => ({
                          value: p.portId,
                          label: p.label,
                        }))}
                        onChange={(portId) => void selectPort(portId)}
                      />
                      <Button
                        icon={<ReloadOutlined />}
                        onClick={() => void enumeratePorts()}
                        title={t("connection.portRefresh")}
                      />
                    </Flex>
                  ) : (
                    <Flex gap={6} vertical>
                      <Button
                        icon={<UsbOutlined />}
                        onClick={() => void selectPort()}
                      >
                        {t("connection.portSelect")}
                      </Button>
                      {selectedHandle !== null ? (
                        <Tag className="connection-settings__port-name">
                          {selectedHandle.label}
                        </Tag>
                      ) : null}
                    </Flex>
                  )}
                </ConnectionField>
              </div>
              <h3>{t("connection.groupCommunication")}</h3>
              <div className="settings-fields">
                <Controller
                  name="baudRate"
                  control={control}
                  render={({ field }) => (
                    <ConnectionField label={t("connection.baudRate")}>
                      <Select
                        aria-label={t("connection.baudRate")}
                        title=""
                        style={{ width: "100%" }}
                        value={field.value}
                        onChange={(v) => field.onChange(v)}
                        options={Array.from(
                          new Set([...serialSupport.baudRates, field.value]),
                        ).map((v) => ({
                          value: v,
                          label: String(v),
                          title: "",
                          disabled:
                            !serialSupport.customBaudRates &&
                            !serialSupport.baudRates.includes(v),
                        }))}
                      />
                    </ConnectionField>
                  )}
                />
                <Controller
                  name="dataBits"
                  control={control}
                  render={({ field }) => (
                    <ConnectionField label={t("connection.dataBits")}>
                      <Select
                        aria-label={t("connection.dataBits")}
                        title=""
                        style={{ width: "100%" }}
                        value={field.value}
                        onChange={(v) => field.onChange(v)}
                        options={[7, 8].map((v) => ({
                          disabled: !serialSupport.dataBits.includes(v),
                          value: v,
                          label: t("connection.bitCount", { count: v }),
                          title: "",
                        }))}
                      />
                    </ConnectionField>
                  )}
                />
                <Controller
                  name="stopBits"
                  control={control}
                  render={({ field }) => (
                    <ConnectionField label={t("connection.stopBits")}>
                      <Select
                        aria-label={t("connection.stopBits")}
                        title=""
                        style={{ width: "100%" }}
                        value={field.value}
                        onChange={(v) => field.onChange(v)}
                        options={[1, 1.5, 2].map((v) => ({
                          disabled: !serialSupport.stopBits.includes(v),
                          value: v,
                          label: t("connection.bitCount", { count: v }),
                          title: "",
                        }))}
                      />
                    </ConnectionField>
                  )}
                />
                <Controller
                  name="parity"
                  control={control}
                  render={({ field }) => (
                    <ConnectionField label={t("connection.parity")}>
                      <Select
                        aria-label={t("connection.parity")}
                        title=""
                        style={{ width: "100%" }}
                        value={field.value}
                        onChange={(v) => field.onChange(v)}
                        options={[
                          {
                            value: "none",
                            label: t("connection.parityNone"),
                            title: "",
                          },
                          {
                            value: "even",
                            label: t("connection.parityEven"),
                            title: "",
                          },
                          {
                            value: "odd",
                            label: t("connection.parityOdd"),
                            title: "",
                          },
                        ]}
                      />
                    </ConnectionField>
                  )}
                />
                <Controller
                  name="flowControl"
                  control={control}
                  render={({ field }) => (
                    <ConnectionField label={t("connection.flowControl")}>
                      <Select
                        aria-label={t("connection.flowControl")}
                        title=""
                        style={{ width: "100%" }}
                        value={field.value}
                        onChange={(v) => field.onChange(v)}
                        options={[
                          {
                            value: "off",
                            label: t("connection.flowOff"),
                            title: "",
                          },
                          {
                            value: "rts-cts",
                            label: t("connection.flowRtsCts"),
                            title: "",
                            disabled:
                              !serialSupport.flowControl.includes("rts-cts"),
                          },
                          {
                            value: "xon-xoff",
                            label: t("connection.flowXonXoff"),
                            title: "",
                            disabled:
                              !serialSupport.flowControl.includes("xon-xoff"),
                          },
                        ]}
                      />
                    </ConnectionField>
                  )}
                />
              </div>
              <h3>{t("connection.groupOption")}</h3>
              <div className="settings-fields">
                <Controller
                  name="rtuTimeout"
                  control={control}
                  render={({ field }) => (
                    <ConnectionField label={t("connection.timeout")}>
                      <Select
                        aria-label={t("connection.timeout")}
                        title=""
                        style={{ width: "100%" }}
                        showSearch
                        value={field.value}
                        onChange={(v) => field.onChange(v)}
                        optionFilterProp="label"
                        options={RTU_TIMEOUT_OPTIONS.map((v) => ({
                          value: v,
                          label: `${v} ms`,
                          title: "",
                        }))}
                      />
                    </ConnectionField>
                  )}
                />
                <Controller
                  name="retry"
                  control={control}
                  render={({ field, fieldState }) => (
                    <ConnectionField label={t("connection.retry")}>
                      <ConnectionNumber
                        invalid={fieldState.invalid}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        aria-label={t("connection.retry")}
                        style={{ width: "100%" }}
                        min={0}
                        max={10}
                        value={field.value}
                        onChange={(v) =>
                          field.onChange(v ?? defaultConfig.rtu.retryCount)
                        }
                      />
                    </ConnectionField>
                  )}
                />
              </div>
            </section>
          </ConfigProvider>
        ) : null}
        {protocol === "tcp" ? (
          <ConfigProvider
            componentDisabled={!supportsTcp || protocol !== "tcp"}
          >
            <section aria-label={t("connection.protocolTcp")}>
              <h3>{t("connection.target")}</h3>
              <div className="settings-fields">
                <Controller
                  name="host"
                  control={control}
                  render={({ field, fieldState }) => (
                    <ConnectionField label={t("connection.host")}>
                      <Input
                        aria-label={t("connection.host")}
                        ref={field.ref}
                        aria-invalid={fieldState.invalid}
                        aria-describedby={
                          fieldState.invalid ? hostErrorId : undefined
                        }
                        status={fieldState.invalid ? "error" : ""}
                        placeholder="192.168.1.10"
                        value={field.value}
                        onChange={(e) => field.onChange(e.target.value)}
                      />
                      {fieldState.invalid && (
                        <Typography.Text
                          id={hostErrorId}
                          role="alert"
                          type="danger"
                        >
                          {t("errors.tcpHostInvalid")}
                        </Typography.Text>
                      )}
                    </ConnectionField>
                  )}
                />
                <Controller
                  name="port"
                  control={control}
                  render={({ field, fieldState }) => (
                    <ConnectionField label={t("connection.portTcp")}>
                      <ConnectionNumber
                        invalid={fieldState.invalid}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        aria-label={t("connection.portTcp")}
                        style={{ width: "100%" }}
                        min={1}
                        max={65535}
                        value={field.value}
                        onChange={(v) => field.onChange(v ?? 502)}
                      />
                    </ConnectionField>
                  )}
                />
                <Controller
                  name="unitId"
                  control={control}
                  render={({ field, fieldState }) => (
                    <ConnectionField
                      label={t("connection.unitId")}
                      hint={t("connection.unitIdHint")}
                    >
                      <ConnectionNumber
                        invalid={fieldState.invalid}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        aria-label={t("connection.unitId")}
                        style={{ width: "100%" }}
                        min={0}
                        max={255}
                        value={field.value}
                        onChange={(v) => field.onChange(v ?? 0)}
                      />
                    </ConnectionField>
                  )}
                />
              </div>
              <h3>{t("connection.groupOption")}</h3>
              <div className="settings-fields">
                <Controller
                  name="tcpTimeout"
                  control={control}
                  render={({ field, fieldState }) => (
                    <ConnectionField label={t("connection.timeout")}>
                      <ConnectionNumber
                        invalid={fieldState.invalid}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        aria-label={t("connection.timeout")}
                        style={{ width: "100%" }}
                        min={50}
                        max={60000}
                        value={field.value}
                        onChange={(v) => field.onChange(v ?? 50)}
                      />
                    </ConnectionField>
                  )}
                />
                <Controller
                  name="retry"
                  control={control}
                  render={({ field, fieldState }) => (
                    <ConnectionField label={t("connection.retry")}>
                      <ConnectionNumber
                        invalid={fieldState.invalid}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        aria-label={t("connection.retry")}
                        style={{ width: "100%" }}
                        min={0}
                        max={10}
                        value={field.value}
                        onChange={(v) => field.onChange(v ?? 1)}
                      />
                    </ConnectionField>
                  )}
                />
                <Controller
                  name="autoReconnect"
                  control={control}
                  render={({ field }) => (
                    <ConnectionField
                      label={t("connection.autoReconnect")}
                      hint={t("connection.autoReconnectHint")}
                    >
                      {/* 自动重连：PRD §8.3 P1（落地，有限次数 + 指数退避）。 */}
                      <Switch
                        aria-label={t("connection.autoReconnect")}
                        checked={field.value}
                        onChange={(checked) => field.onChange(checked)}
                      />
                    </ConnectionField>
                  )}
                />
              </div>
            </section>
          </ConfigProvider>
        ) : null}
        {connectionState !== "disconnected" && connectionState !== "failed" ? (
          <div style={{ marginTop: 8 }}>
            <Badge
              status={STATE_BADGE_STATUS[connectionState]}
              text={t(`state.${connectionState}`)}
            />
          </div>
        ) : null}
        {connectError !== null ? (
          <Alert
            type="error"
            showIcon
            title={connectError}
            style={{ marginTop: 8 }}
          />
        ) : null}
      </div>
    </Modal>
  );
}
