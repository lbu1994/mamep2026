import { useMemo, useState } from "react";
import { usePluginContributions } from "../../features/plugin/use-contributions";
import { type TableTypeContribution } from "../../features/plugin/plugin-registries";
import type { SheetType } from "@mamep2026/domain";
import {
  basicTablesProtocolId,
  CORE_TABLE_TYPES,
  isCoreSheetType,
  defaultConfig,
} from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import type { DocumentationContribution } from "../../features/help/documentation-markdown";
import type { useToolPages } from "./useToolPages";
import type { useWorkspaceSelection } from "./useWorkspaceSelection";

export function useSheetGroups(
  toolPagesModel: ReturnType<typeof useToolPages>,
  workspaceSelectionModel: ReturnType<typeof useWorkspaceSelection>,
) {
  const { host } = toolPagesModel;
  const { allSheetMeta, activeSheetId } = workspaceSelectionModel;
  const documentationContributions = usePluginContributions<DocumentationContribution>(
    host,
    "documentation",
  );
  // 表类型贡献：侧边栏按协议分组，插件组动态加载（插件启用 + 能力矩阵支持）。
  const tableTypeContributions = usePluginContributions<TableTypeContribution>(host, "tableTypes");
  const sheetGroups = useMemo(() => {
    const supportedProtocols = host?.capabilities.protocolExtensions ?? [];
    const groups: Array<{
      key: string;
      sheetType: SheetType;
      addressLayout?: TableTypeContribution["addressLayout"];
      titleKey: string;
    }> = [
      // 核心组：标准 Modbus 保持寄存器，恒存在。分组标题统一取核心表类型元数据
      // （列语义泛化：不再使用侧边栏专属的 03H/10H 文案键）。
      {
        key: "holding-register",
        sheetType: "holding-register",
        titleKey: "table.tableType.holdingRegister",
      },
    ];
    // Core table IDs select RTU or TCP codecs in the active session.
    // Only show tables declared by the host's protocol capabilities.
    for (const meta of CORE_TABLE_TYPES) {
      if (meta.id === "holding-register") continue;
      const protocol = basicTablesProtocolId(meta.id);
      if (!supportedProtocols.includes(protocol)) continue;
      groups.push({
        key: meta.id,
        sheetType: meta.id,
        titleKey: meta.titleKey,
      });
    }
    for (const contribution of tableTypeContributions) {
      const { id, protocolId, titleKey } = contribution.payload;
      if (!supportedProtocols.includes(protocolId)) continue;
      const sheetType = `${contribution.pluginId}:${id}` as SheetType;
      groups.push({
        key: sheetType,
        sheetType,
        titleKey,
        addressLayout: contribution.payload.addressLayout,
      });
    }
    return groups;
  }, [host, tableTypeContributions]);
  const unavailableSheets = useAppStore((s) => s.unavailablePluginSheetIds);
  const sheetMeta = useMemo(() => {
    const available = new Set(sheetGroups.map((group) => group.sheetType));
    return allSheetMeta.filter(
      (sheet) => available.has(sheet.type) && !unavailableSheets.has(sheet.sheetId),
    );
  }, [allSheetMeta, sheetGroups, unavailableSheets]);
  // 当前活动表：仅在「打开」的表中寻找（关闭的表不在页签栏，也不应成为活动表）。
  const currentSheet = useMemo(
    () =>
      sheetMeta.find((sheet) => sheet.sheetId === activeSheetId && sheet.open) ??
      sheetMeta.find((sheet) => sheet.open),
    [sheetMeta, activeSheetId],
  );

  const activeSheetSlaveAddress = useAppStore(
    (s) =>
      s.workspace.sheets.find((sh) => sh.sheetId === currentSheet?.sheetId)?.slaveAddress ??
      defaultConfig.registerTable.slaveAddress,
  );
  // 分组折叠状态：受控 openKeys + 记忆用户手动折叠的组。
  // 不用 defaultOpenKeys——插件贡献晚于 Menu 挂载加载时，新组会默认折叠、
  // 用户看不到「67H 组」入口；这里对未手动折叠的组恒展开（新组加入即展开）。
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [groupTables, setGroupTables] = useState(false);
  // 插件区首次单独选择前，沿用原有的侧栏分组设置。
  const [pluginGroupingOverride, setPluginGroupingOverride] = useState<boolean | null>(null);
  const groupPluginTables = pluginGroupingOverride ?? groupTables;
  const coreGroups = sheetGroups.filter((group) => isCoreSheetType(group.sheetType));
  const pluginGroups = sheetGroups.filter((group) => !isCoreSheetType(group.sheetType));
  const handleGroupOpenChange = (groups: typeof sheetGroups, keys: string[]): void => {
    setCollapsedGroups((previous) => {
      const next = new Set(previous);
      for (const group of groups) {
        if (keys.includes(group.key)) next.delete(group.key);
        else next.add(group.key);
      }
      return next;
    });
  };
  const addSheet = useAppStore((s) => s.addSheet);
  const renameSheet = useAppStore((s) => s.renameSheet);

  return {
    currentSheet,
    sheetMeta,
    renameSheet,
    documentationContributions,
    activeSheetSlaveAddress,
    tableTypeContributions,
    sheetGroups,
    addSheet,
    groupTables,
    setGroupTables,
    coreGroups,
    collapsedGroups,
    handleGroupOpenChange,
    pluginGroups,
    groupPluginTables,
    setPluginGroupingOverride,
  };
}
