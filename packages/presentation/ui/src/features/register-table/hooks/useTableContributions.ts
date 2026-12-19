import { useId } from "react";
import { App as AntApp } from "antd";
import { coreTableTypeMeta, sheetTypeWritable } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { usePluginContributions } from "../../plugin/use-contributions";
import type { TableTypeContribution, MenuCommand } from "../../plugin/plugin-registries";
import { isCommunicationAvailable } from "../../../host/communication-gate";
import { useTableTranslation } from "../shared/table-context";
import type { RegisterTableProps } from "../shared/table-layout";

export function useTableContributions(props: RegisterTableProps) {
  const { sheetId, deferBody = false } = props;
  const { t, i18n } = useTableTranslation();
  // antd 全局 message（App.useApp）：Read All 完成结果富内容提示；
  // 由插件声明需要确认的命令使用宿主弹窗。
  // 应用已在 MamepApp 用 <AntApp> 包裹（测试须包 <AntApp>，见 BottomPanel.test.tsx）。
  const { message } = AntApp.useApp();
  const host = useAppStore((s) => s.host);
  // 插件工具栏动作贡献：payload 为数组（一插件可贡献多个动作），
  // 按目标表类型过滤（核心表匹配 holding-register；插件表匹配 <pluginId>:<tableTypeId>）。
  const sheetType = useAppStore(
    (s) => s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.type ?? "holding-register",
  );
  // 本表可写（位明细）：只读表（discrete-input/input-register）位切换与位注释编辑禁用。
  const dataTypeResolver = useAppStore((s) => s.dataTypeResolver);
  const tableTypeContributions = usePluginContributions<TableTypeContribution>(host, "tableTypes");
  const pluginTable = tableTypeContributions.find(
    ({ pluginId, payload }) => sheetType === `${pluginId}:${payload.id}`,
  )?.payload;
  // 插件表可声明协议不支持写入：连同核心只读表一起隐藏写入列与位编辑。
  const sheetWritable =
    sheetTypeWritable(sheetType, pluginTable !== undefined) && pluginTable?.writeDisabled !== true;
  const titleKey = coreTableTypeMeta(sheetType)?.titleKey ?? pluginTable?.titleKey;
  const tableTypeTitle = titleKey === undefined ? sheetType : t(titleKey);
  // 插件表可把地址列声明为另一种可编辑表示（如“参数” ↔“编号”）。
  // 运行时未注册时整列隐藏；resolver 闭包读取当前注册表，插件启停自动生效。
  const pluginAlias = pluginTable?.addressAlias;
  const addressAliasResolver = useAppStore((s) => s.addressAliasResolver);
  const addressAliasHandlers = pluginAlias ? addressAliasResolver(pluginAlias.id) : null;
  const addressAliasTitle =
    pluginAlias === undefined || addressAliasHandlers === null ? null : t(pluginAlias.titleKey);
  const addressTitle =
    pluginAlias?.addressTitleKey === undefined ? null : t(pluginAlias.addressTitleKey);
  const commands = usePluginContributions<import("@mamep2026/plugin-api/host").PluginCommand[]>(
    host,
    "commands",
  );
  const menus = usePluginContributions<import("@mamep2026/plugin-api/host").PluginMenu[]>(
    host,
    "menus",
  );
  const toolbarActions = menus.flatMap(({ pluginId, payload }) => {
    const owned = commands.find((group) => group.pluginId === pluginId)?.payload;
    return payload.flatMap((menu) => {
      const command = owned?.find((item) => item.id === menu.command);
      if (!command || (command.scope === "table" && !command.targetTableTypes.includes(sheetType)))
        return [];
      const placement: MenuCommand["placement"] =
        menu.location === "table.toolbar" ? "toolbar" : "communication-menu";
      return [{ pluginId, payload: { ...command, placement } }];
    });
  });
  // 连接状态订阅：连接/断开时刷新（工具栏「从站地址 / Unit ID」label 按活动协议切换，
  // TCP Unit ID 会话内动态修改；协议只在连接时变化）。
  const connectionState = useAppStore((s) => s.connectionState);
  const communicationAvailable = isCommunicationAvailable(connectionState);
  const communicationReasonId = useId();
  const slaveAddressInputId = useId();
  const setConnectionModalOpen = useAppStore((s) => s.setConnectionModalOpen);

  return {
    tableTypeTitle,
    slaveAddressInputId,
    t,
    sheetId,
    communicationAvailable,
    communicationReasonId,
    pluginTable,
    deferBody,
    host,
    sheetWritable,
    addressTitle,
    connectionState,
    message,
    pluginAlias,
    addressAliasHandlers,
    addressAliasTitle,
    sheetType,
    dataTypeResolver,
    i18n,
    setConnectionModalOpen,
    toolbarActions,
  };
}
