import { defaultConfig } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { usePluginContributions } from "../../plugin/use-contributions";
import type { AddressTransformContribution } from "../../plugin/plugin-registries";
import { requestRouteForSheet } from "../../../host/request-route";
import { writeVerifyToValue } from "../shared/write-verify";
import type { useTableContributions } from "./useTableContributions";

export function useTableSettings(
  tableContributionsModel: ReturnType<typeof useTableContributions>,
) {
  const { sheetId, t, addressTitle, host, connectionState } = tableContributionsModel;

  // 只订阅本表的 Register 地址进制：行数据变化不触发本选择器，
  // 配合 updateRow 外科手术式更新，非活动表在单行更新时完全不重渲染（性能优化）。
  const registerRadix = useAppStore(
    (s) => s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.registerRadix ?? "dec",
  );
  const addressRadixLabel = t(registerRadix === "hex" ? "table.radixHex" : "table.radixDec");
  const addressMainLabel = addressTitle ?? t("table.settingsAddress");
  const addressColumnLabel =
    addressTitle ?? t(registerRadix === "hex" ? "table.addressHex" : "table.addressDec");
  // 本表的 Slave Address（每表独立，随表持久化）：受控组件直接读 store、
  // onChange 提交 store（无本地 state 同步问题，区别于列宽拖拽的本地态）。
  const slaveAddress = useAppStore(
    (s) =>
      s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.slaveAddress ??
      defaultConfig.registerTable.slaveAddress,
  );
  const setSheetSlaveAddress = useAppStore((s) => s.setSheetSlaveAddress);
  // 本表写后回读配置（每表独立）：默认关闭。
  const writeVerifyValue = useAppStore((s) =>
    writeVerifyToValue(
      s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.writeVerify ?? {
        mode: "off" as const,
        delayMs: null,
      },
    ),
  );
  const setSheetWriteVerify = useAppStore((s) => s.setSheetWriteVerify);
  // 本表地址变换配置（每表独立）：默认不调整（null）。
  const sheetAddressTransform = useAppStore(
    (s) => s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.addressTransform ?? null,
  );
  const setSheetAddressTransform = useAppStore((s) => s.setSheetAddressTransform);
  // 地址变换贡献：按当前表的协议列出已激活的实现。
  const addressTransformContributions = usePluginContributions<AddressTransformContribution>(
    host,
    "addressTransforms",
  );
  // 活动协议：TCP 连接时工具栏值语义为 Unit ID（label 随之切换）；
  // 未连接/RTU 时恒为从站地址。
  const activeProtocol =
    host !== null && host !== undefined && connectionState === "connected"
      ? host.getCommProperties().protocol
      : "rtu";
  const availableTransforms = addressTransformContributions.filter(({ payload }) => {
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((entry) => entry.sheetId === sheetId);
    return (
      payload.protocol === activeProtocol ||
      (sheet !== undefined &&
        host != null &&
        payload.protocol === requestRouteForSheet(host, sheet).protocol)
    );
  });

  return {
    activeProtocol,
    slaveAddress,
    setSheetSlaveAddress,
    sheetAddressTransform,
    availableTransforms,
    setSheetAddressTransform,
    registerRadix,
    addressMainLabel,
    addressRadixLabel,
    addressColumnLabel,
    writeVerifyValue,
    setSheetWriteVerify,
  };
}
