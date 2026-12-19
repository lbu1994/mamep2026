import Button from "antd/es/button";
import Flex from "antd/es/flex";
import Select from "antd/es/select";
import Tag from "antd/es/tag";
import Typography from "antd/es/typography";
import { ReloadOutlined, UsbOutlined } from "@ant-design/icons";
import { ConnectionField } from "./ConnectionFields";
import type { useConnectionForm } from "./useConnectionForm";

export function SerialPortField({ model }: { model: ReturnType<typeof useConnectionForm> }) {
  const { t, enumerating, selectedPortId, portOptions, selectedHandle } =
    model.connectionStateModel;
  const { isMock, isEnumerated } = model.connectionProfileModel;
  const { enumeratePorts, selectPort } = model.serialSelectionModel;
  return (
    <div className="settings-fields">
      <ConnectionField label={t("connection.port")}>
        {isMock ? (
          <Tag>{t("connection.portMock")}</Tag>
        ) : isEnumerated ? (
          <Flex gap={8} align="center">
            <Select
              aria-label={t("connection.port")}
              placeholder={t("connection.portSelectPlaceholder")}
              loading={enumerating}
              value={selectedPortId ?? undefined}
              // 用户点开下拉框即枚举（用户手势，满足 requestPort 的权限要求）。
              // 注：antd v6 用 onOpenChange（onDropdownVisibleChange 已弃用）。
              onOpenChange={(open) => {
                if (open) void enumeratePorts();
              }}
              notFoundContent={
                <Flex vertical align="center" gap={4} style={{ padding: "8px 0" }}>
                  <Typography.Text type="secondary">{t("connection.portEmpty")}</Typography.Text>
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
            <Button icon={<UsbOutlined />} onClick={() => void selectPort()}>
              {t("connection.portSelect")}
            </Button>
            {selectedHandle !== null ? (
              <Tag className="connection-settings__port-name">{selectedHandle.label}</Tag>
            ) : null}
          </Flex>
        )}
      </ConnectionField>
    </div>
  );
}
