import {
  coreTableTypeMeta,
  deviceText,
  devicePluginId,
  sameDevice,
  type SheetId,
} from "@mamep2026/domain";
import {
  applyDefinition,
  buildDeviceIndex,
  type DeviceIndex,
} from "@mamep2026/register-table";
import {
  parseDevice,
  deviceIssues,
  deviceSummary,
} from "@mamep2026/plugin-api/devices";
import { useAppStore } from "../../state/app-store";
import {
  type TableTypeContribution,
  tableTypeContributionForSheet,
} from "../plugin/plugin-registries";
import { useDevices, type Entry, issue } from "./state";

function catalog() {
  const { host, dataTypeResolver, workspace } = useAppStore.getState(),
    registry = host?.pluginRegistry;
  const entries: Entry[] = [],
    errors: string[] = [];
  const language = workspace.preferences.language;
  const tables =
    registry?.getContributions<TableTypeContribution>("tableTypes") ?? [];
  for (const { payload, pluginId } of registry?.getContributions<{
    source: string;
  }>("deviceDescriptions") ?? []) {
    try {
      const content = registry
        ?.getResources(pluginId)
        ?.find((r) => r.path === payload.source);
      if (!content) throw Error("Missing " + payload.source);
      const source = content.content;
      const d = deviceSummary(content);
      const indexes = new Map<string, WeakRef<DeviceIndex>>();
      let device = d.ref;
      function load() {
        let value = device.deref();
        if (!value) {
          value = parseDevice(source);
          device = new WeakRef(value);
        }
        return value;
      }
      const group =
        devicePluginId(d) === pluginId
          ? d.publisher
          : (registry?.list().find((p) => p.id === pluginId)?.name ?? pluginId);
      const types = d.types.filter(
        (t) => coreTableTypeMeta(t) || tableTypeContributionForSheet(t, tables),
      );
      entries.push({
        key: JSON.stringify([pluginId, d.id]),
        deviceId: d.id,
        pluginId,
        group,
        source,
        version: d.version,
        displayName: deviceText(d.name, language, d.defaultLanguage),
        types,
        load,
        index(sheet) {
          const key = JSON.stringify([sheet.type, sheet.addressLayout]);
          const cached = indexes.get(key)?.deref();
          if (cached) return cached;
          const value = load();
          const table = tableTypeContributionForSheet(
            sheet.type,
            tables,
          )?.payload;
          const definitionMode =
            coreTableTypeMeta(sheet.type)?.definitionMode ??
            table?.definitionMode;
          if (!definitionMode) throw Error("Unknown table type " + sheet.type);
          const problems = deviceIssues(value, {
            table: (id) =>
              id === sheet.type && table
                ? {
                    layout: sheet.addressLayout,
                    allowedTypeOptions: table.allowedTypeOptions,
                    hiddenTypeOptions: table.hiddenTypeOptions,
                    definitionMode,
                  }
                : undefined,
            units: (type) =>
              dataTypeResolver.isKnown(type)
                ? dataTypeResolver.unitCount(type)
                : null,
          });
          if (problems.length)
            throw Error(
              problems.map((p) => p.path + ": " + p.message).join("\n"),
            );
          const result = buildDeviceIndex(
            value,
            pluginId,
            { type: sheet.type, addressLayout: sheet.addressLayout, definitionMode },
            language,
            !table?.hiddenTypeOptions?.includes("binary") &&
              (!table?.allowedTypeOptions ||
                table.allowedTypeOptions.includes("binary")),
          );
          result.allowHex =
            !table?.hiddenTypeOptions?.includes("hex") &&
            (!table?.allowedTypeOptions ||
              table.allowedTypeOptions.includes("hex"));
          indexes.set(key, new WeakRef(result));
          return result;
        },
      });
    } catch (e) {
      errors.push(issue(e));
    }
  }
  return { entries, errors };
}
export function connectDevices(reload: boolean) {
  if (useDevices.getState().installing) return;
  const { entries, errors } = reload
    ? catalog()
    : { entries: useDevices.getState().entries, errors: [] };
  const indexes = new Map<SheetId, DeviceIndex>();
  const { workspace, dataTypeResolver } = useAppStore.getState();
  const sheets = workspace.sheets;
  const refreshed = sheets.slice();
  let changed = false;
  const previous = useDevices.getState().indexes;
  for (const sheet of sheets) {
    const entry = entries.find(
      (e) =>
        e.types.includes(sheet.type) &&
        sameDevice(e, sheet.device) &&
        e.version === sheet.device?.version,
    );
    if (!entry) continue;
    try {
      const index = entry.index(sheet);
      indexes.set(sheet.sheetId, index);
      if (previous.get(sheet.sheetId) === index) continue;
      let dirty = sheet.device?.displayName !== index.binding.displayName;
      const rows = sheet.rows.map((row) => {
        const item = index.byId.get(row.definition?.id ?? "");
        if (
          !item ||
          item.address !== row.addressValue?.value ||
          item.count !== row.registerCount
        )
          return row;
        try {
          const next = applyDefinition(
            sheet,
            row,
            item,
            index,
            dataTypeResolver,
            "upgrade",
          );
          if (
            next.name === row.name &&
            next.dataType === row.dataType &&
            JSON.stringify([next.definition, next.registers, next.bitNames]) ===
              JSON.stringify([row.definition, row.registers, row.bitNames])
          )
            return row;
          dirty = true;
          return next;
        } catch (e) {
          errors.push(issue(e));
          return row;
        }
      });
      if (dirty) {
        changed = true;
        refreshed[sheets.indexOf(sheet)] = {
          ...sheet,
          rows,
          device: index.binding,
        };
      }
    } catch (e) {
      errors.push(issue(e));
    }
  }
  if (changed)
    useAppStore.setState({ workspace: { ...workspace, sheets: refreshed } });
  useDevices.setState({
    entries,
    indexes,
    error: errors.join("\n") || undefined,
  });
}
