import {
  coreTableTypeMeta,
  sameDevice,
  type RegisterSheet,
  type DeviceDescription,
} from "@mamep2026/domain";
import {
  type PluginManifest,
  type PluginResource,
  TABLE_TYPES_SCHEMA,
} from "@mamep2026/plugin-api/host";
import {
  parseDevice,
  packageDevices,
  deviceIssues,
} from "@mamep2026/plugin-api/devices";
import { buildDeviceIndex, matchSheet } from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
import { type TableTypeContribution } from "../plugin/plugin-registries";
import { useDevices } from "./state";
import {
  type Change,
  applyUpdates,
  changedRows,
  pauseForUpdate,
} from "./changes";
import { Overview } from "./Overview";
import { Diff } from "./Preview";
import type { AppHost } from "../../host/host";

function candidates(
  manifest: PluginManifest,
  text: string,
  resources?: PluginResource[],
) {
  const { host, dataTypeResolver } = useAppStore.getState();
  const tables = new Map<string, TableTypeContribution>();
  for (const c of host?.pluginRegistry.getContributions<TableTypeContribution>(
    "tableTypes",
  ) ?? []) {
    if (c.pluginId !== manifest.id)
      tables.set(c.pluginId + ":" + c.payload.id, c.payload);
  }
  for (const t of TABLE_TYPES_SCHEMA.parse(
    manifest.contributes.tableTypes ?? [],
  ))
    tables.set(manifest.id + ":" + t.id, t);
  const devices = resources
    ? [...packageDevices(manifest, resources).values()].map((v) => v.device)
    : [parseDevice(text)];
  return devices.map((device) => {
    const errors = deviceIssues(device, {
      table: (id) => {
        const table = tables.get(id);
        return table
          ? {
              layout: table.addressLayout,
              allowedTypeOptions: table.allowedTypeOptions,
              hiddenTypeOptions: table.hiddenTypeOptions,
              definitionMode: table.definitionMode,
            }
          : undefined;
      },
      units: (id) =>
        dataTypeResolver.isKnown(id) ? dataTypeResolver.unitCount(id) : null,
    });
    if (errors.length)
      throw Error(errors.map((e) => e.path + ": " + e.message).join("\n"));
    const types = Object.values(device.addressSpaces)
      .flatMap((s) => s.tableTypes)
      .filter((t) => coreTableTypeMeta(t) || tables.has(t));
    return { device, types, tables };
  });
}
function plan(
  sheet: RegisterSheet,
  device: DeviceDescription,
  pluginId: string,
  table?: TableTypeContribution,
): Change {
  const state = useAppStore.getState();
  const definitionMode =
    coreTableTypeMeta(sheet.type)?.definitionMode ?? table?.definitionMode;
  if (!definitionMode) throw Error("Unknown table type " + sheet.type);
  const index = buildDeviceIndex(
    device,
    pluginId,
    { type: sheet.type, addressLayout: sheet.addressLayout, definitionMode },
    state.workspace.preferences.language,
    !table?.hiddenTypeOptions?.includes("binary") &&
      (!table?.allowedTypeOptions ||
        table.allowedTypeOptions.includes("binary")),
  );
  return {
    before: sheet,
    index,
    after: matchSheet(sheet, index, state.dataTypeResolver, "upgrade"),
  };
}
export function prepareInstall(
  manifest: PluginManifest,
  text: string,
  resources?: PluginResource[],
) {
  const devices = candidates(manifest, text, resources);
  const zh = useAppStore.getState().workspace.preferences.language === "zh-CN";
  const { workspace, host } = useAppStore.getState();
  const generation = host?.pluginRegistry.getVersion();
  const sheets = workspace.sheets.filter(
    (s) => s.device?.pluginId === manifest.id,
  );
  const changes: Change[] = [];
  const summary = devices.map(({ device, types, tables }) => {
    const affected = sheets.filter(
      (s) =>
        sameDevice(s.device, { pluginId: manifest.id, deviceId: device.id }) &&
        types.includes(s.type),
    );
    const updates = affected.map((s) =>
      plan(s, device, manifest.id, tables.get(s.type)),
    );
    changes.push(...updates);
    const old = host?.pluginRegistry.getResources(manifest.id);
    const previous = host?.pluginRegistry
      .list()
      .find((m) => m.id === manifest.id);
    const prior =
      previous && old
        ? packageDevices(previous, old).get(device.id)?.device
        : undefined;
    const ids = (d: DeviceDescription) =>
      new Set(
        Object.values(d.addressSpaces).flatMap((s) =>
          s.registers.map((r) => r.id),
        ),
      );
    const before = prior ? ids(prior) : new Set<string>(),
      after = ids(device);
    return (
      <details key={device.id} open={devices.length === 1 || updates.length > 0}>
        <summary>
          <span>{device.id}</span>
          <span className="device-install__counts">
            <span>{zh ? "新增" : "Added"} {[...after].filter((id) => !before.has(id)).length}</span>
            <span>{zh ? "移除" : "Removed"} {[...before].filter((id) => !after.has(id)).length}</span>
          </span>
        </summary>
        <Overview device={device} types={types} />
        {updates.map((c) => (
          <Diff key={c.before.sheetId} change={c} />
        ))}
      </details>
    );
  });
  const missing = sheets.filter((s) => !changes.some((c) => c.before === s));
  const content = (
    <div className="device-install">
      {!!sheets.length && (
        <p role="note">
          {zh
            ? "更换插件会同步关联表格，不能撤销。"
            : "Replacing this plugin updates linked tables and cannot be undone."}
        </p>
      )}
      {summary}
      {missing.map((s) => (
        <p key={s.sheetId}>
          {s.name} · {zh ? "不可用" : "Unavailable"}
        </p>
      ))}
    </div>
  );
  async function install<T extends { ok: boolean }>(
    target: AppHost,
    run: () => Promise<T>,
  ) {
    if (!changes.length) return run();
    if (target !== host || generation !== target.pluginRegistry.getVersion())
      throw Error("Plugins changed. Reopen preview.");
    if (useDevices.getState().installing) throw Error("Update in progress");
    useDevices.setState({ installing: true });
    try {
      return await pauseForUpdate(changes, async () => {
        const state = useAppStore.getState();
        const revision = state.workspace;
        const latest = changes.map(({ before, index }) => {
          const sheet = revision.sheets.find(
            (s) => s.sheetId === before.sheetId,
          );
          if (!sheet || !index || !sameConfiguration(sheet, before))
            throw Error("Table changed. Reopen preview.");
          return plan(
            sheet,
            index.device,
            manifest.id,
            devices[0]?.tables.get(sheet.type),
          );
        });
        applyUpdates(latest);
        let result: T;
        try {
          await save(target);
          result = await run();
        } catch (e) {
          await restore();
          throw e;
        }
        if (!result.ok) await restore();
        return result;
        async function restore() {
          const current = useAppStore.getState().workspace;
          const sheets = current.sheets.map((s) => restoreStopped(s, latest));
          useAppStore.setState({
            workspace: { ...current, sheets },
            undoStack: state.undoStack,
            redoStack: state.redoStack,
          });
          await save(target);
        }
      });
    } finally {
      useDevices.setState({ installing: false });
    }
  }
  return { content, install };
}
async function save(host: AppHost) {
  host.scheduleSave(useAppStore.getState().workspace);
  const result = await host.flush();
  if (!result.ok)
    throw Error(result.error.technicalMessage ?? result.error.code);
}
function sameConfiguration(current: RegisterSheet, old: RegisterSheet) {
  if (current === old) return true;
  const key = (sheet: RegisterSheet) =>
    JSON.stringify([
      sheet.type,
      sheet.device,
      sheet.addressLayout,
      sheet.rows.map((r) => [
        r.rowId,
        r.addressDraft,
        r.registerCount,
        r.dataType,
        r.definition,
        r.comment,
        r.name,
        r.registers,
        r.bitComments,
        r.bitNames,
      ]),
    ]);
  return key(current) === key(old);
}

function restoreStopped(current: RegisterSheet, changes: Change[]) {
  const original = changes.find((c) => c.before.sheetId === current.sheetId);
  if (!original) return current;
  const stopped = changedRows([original]);
  const rows = new Map(current.rows.map((r) => [r.rowId, r]));
  return {
    ...original.before,
    rows: original.before.rows.map((row) => {
      if (stopped.has(row.rowId)) return { ...row, pollingEnabled: false };
      const latest = rows.get(row.rowId);
      return latest
        ? {
            ...row,
            registerValues: latest.registerValues,
            cellText: latest.cellText,
          }
        : row;
    }),
  };
}
