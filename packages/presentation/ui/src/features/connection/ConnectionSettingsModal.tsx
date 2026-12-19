import Alert from "antd/es/alert";
import Badge from "antd/es/badge";
import Button from "antd/es/button";
import Modal from "antd/es/modal";
import { ApiOutlined, CloseOutlined, DisconnectOutlined } from "@ant-design/icons";
import type { ConnectionState } from "@mamep2026/communication";
import { extractPersistedSettings } from "./connection-settings-model";
import { ProtocolOptions } from "./ProtocolOptions";
import { RtuOptions } from "./RtuOptions";
import { TcpOptions } from "./TcpOptions";
import { useConnectionForm } from "./useConnectionForm";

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

export function ConnectionSettingsModal(): React.ReactNode {
  const model = useConnectionForm();
  const {
    t,
    open,
    setOpen,
    setConnectionSettings,
    setConnectError,
    selectedPortId,
    host,
    connected,
    connecting,
    disconnecting,
    pluginsReady,
    connectionState,
    connectError,
  } = model.connectionStateModel;
  const { resetOnOpen, getValues, isEnumerated, serialBlocked, supportError, protocol } =
    model.connectionProfileModel;
  const { onDisconnect, onSubmit } = model.connectionSubmitModel;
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
          resetOnOpen();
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
        <Button key="cancel" icon={<CloseOutlined aria-hidden />} onClick={() => setOpen(false)}>
          {t("connection.cancel")}
        </Button>,
        <Button
          key="connect"
          type={connected ? "default" : "primary"}
          danger={connected}
          loading={connecting || disconnecting}
          disabled={!connected && (serialBlocked || supportError !== null || !pluginsReady)}
          icon={connected ? <DisconnectOutlined aria-hidden /> : <ApiOutlined aria-hidden />}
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
      <ProtocolOptions model={model} />
      <div>
        {protocol === "rtu" ? <RtuOptions model={model} /> : null}
        {protocol === "tcp" ? <TcpOptions model={model} /> : null}
        {connectionState !== "disconnected" && connectionState !== "failed" ? (
          <div style={{ marginTop: 8 }}>
            <Badge
              status={STATE_BADGE_STATUS[connectionState]}
              text={t(`state.${connectionState}`)}
            />
          </div>
        ) : null}
        {connectError !== null ? (
          <Alert type="error" showIcon title={connectError} style={{ marginTop: 8 }} />
        ) : null}
      </div>
    </Modal>
  );
}
