import { lazy, Suspense, useEffect, useRef } from "react";
import { type SheetId, sameDevice } from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import { type Entry, openManager, useDevices } from "./state";

const Preview = lazy(() => import("./Preview"));
export function DeviceToolbar({ sheetId }: { sheetId: SheetId }) {
  const entries = useDevices((s) => s.entries),
    panel = useDevices((s) => s.panel),
    error = useDevices((s) => s.error);
  const binding = useAppStore(
    (s) => s.workspace.sheets.find((x) => x.sheetId === sheetId)?.device,
  );
  const type = useAppStore(
    (s) => s.workspace.sheets.find((x) => x.sheetId === sheetId)?.type,
  );
  const choices = entries.filter((e) => type && e.types.includes(type));
  const current = choices.find((e) => sameDevice(e, binding));
  const request = useDevices((s) =>
    s.request?.sheet.sheetId === sheetId ? s.request : undefined,
  );
  const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
  const groups = [...new Set(choices.map((e) => e.group))];
  const active = useAppStore(
    (s) => (s.activeSheetId ?? s.workspace.activeSheetId) === sheetId,
  );
  const asked = useRef("");
  const versionKey =
    current && binding && current.version !== binding.version
      ? JSON.stringify([sheetId, current.key, binding.version, current.version])
      : "";
  useEffect(() => {
    if (!versionKey) {
      asked.current = "";
      return;
    }
    if (
      useDevices.getState().installing ||
      !active ||
      !current ||
      asked.current === versionKey ||
      useDevices.getState().request
    )
      return;
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === sheetId);
    if (sheet) {
      asked.current = versionKey;
      useDevices.setState({
        request: { sheet, entry: current, upgrade: true },
      });
    }
  }, [versionKey, current, active, sheetId]);
  if (!choices.length && !binding) return null;
  function choose(entry?: Entry) {
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((x) => x.sheetId === sheetId);
    if (!sheet) return;
    if (entry)
      useDevices.setState({
        request: {
          sheet,
          entry,
          upgrade:
            sameDevice(entry, binding) && entry.version !== binding?.version,
        },
      });
    else
      void import("./changes").then(({ preview, changeSheet }) =>
        changeSheet(sheet, preview(sheet, undefined, "detach").after),
      );
  }
  const description = [
    binding?.displayName,
    binding?.pluginId,
    binding?.deviceId,
    binding?.version,
    error,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="device-tools">
      <label>
        {zh ? "设备" : "Device"}{" "}
        <select
          style={{ maxWidth: 180 }}
          title={description}
          value={current?.key ?? (binding ? "missing" : "")}
          onChange={(e) =>
            choose(choices.find((item) => item.key === e.target.value))
          }
        >
          <option value="">{zh ? "无" : "None"}</option>
          {binding && !current && (
            <option value="missing" disabled>
              {binding.displayName} · {zh ? "不可用" : "Unavailable"}
            </option>
          )}
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {choices
                .filter((e) => e.group === g)
                .map((e) => (
                  <option key={e.key} value={e.key}>
                    {e.displayName} · {e.version}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      {current && (
        <>
          <button
            onClick={() => openManager(current.key)}
            title={description}
            aria-label="Device details"
          >
            ⓘ
          </button>
          <button onClick={() => choose(current)}>
            {binding?.version !== current.version
              ? zh
                ? "需要更新"
                : "Update Required"
              : zh
                ? "匹配全部"
                : "Match All Registers"}
          </button>
        </>
      )}
      <button
        aria-pressed={!!panel}
        onClick={() =>
          useDevices.setState({ panel: panel ? undefined : sheetId })
        }
      >
        {zh ? "寄存器浏览器" : "Register Browser"}
      </button>
      {request && (
        <Suspense>
          <Preview
            request={request}
            close={() => useDevices.setState({ request: undefined })}
          />
        </Suspense>
      )}
    </span>
  );
}
