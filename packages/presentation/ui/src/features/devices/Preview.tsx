import { pauseForUpdate } from "./changes";
import { useState, useMemo } from "react";
import { App, Modal, Radio } from "antd";
import {
  type RegisterSheet,
  type DeviceOverride,
  sameDevice,
} from "@mamep2026/domain";
import type { MatchMode } from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
import {
  preview,
  differences,
  changeSheet,
  upgrade,
  applyUpdates,
  type Change,
} from "./changes";
import { issue, type Entry, useDevices } from "./state";

const keys: DeviceOverride[] = [
  "name",
  "dataType",
  "unit",
  "byteOrder",
  "wordOrder",
];
type Picks = Map<string, Set<DeviceOverride>>;
export function Diff({
  change,
  picks,
  select,
  ids,
}: {
  change: Change;
  picks?: Picks | undefined;
  select?: ((p: Picks) => void) | undefined;
  ids?: Set<string> | undefined;
}) {
  const rows = differences(change).filter((x) => !ids || ids.has(x.row.rowId));
  const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
  const [page, setPage] = useState(0);
  function toggle(id: string, key: DeviceOverride) {
    const next = new Map(picks),
      fields = new Set(next.get(id));
    if (fields.has(key)) fields.delete(key);
    else fields.add(key);
    next.set(id, fields);
    select?.(next);
  }
  const matched = rows.filter((x) => x.next.definition?.id).length;
  return (
    <section>
      <strong>
        {change.before.name} · {change.before.device?.version} →{" "}
        {change.after.device?.version}
      </strong>
      <p>
        {zh
          ? "匹配 / 未匹配 / 变更 / 解除 / 清空数据"
          : "Matched / Unmatched / Changed / Detached / Clear Data"}

        {[
          matched,
          rows.length - matched,
          rows.filter((x) => x.changed).length,
          rows.filter((x) => x.row.definition?.id && !x.next.definition?.id)
            .length,
          rows.filter((x) => x.clear).length,
        ].join(" / ")}
      </p>
      <div style={{ overflow: "auto", maxHeight: "38vh" }}>
        <table className="device-diff">
          <thead>
            <tr>
              <th>Address</th>
              {keys.map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows
              .slice(page * 50, page * 50 + 50)
              .map(({ row, next, clear, conflict }) => (
                <tr key={row.rowId}>
                  <td>
                    {row.addressDraft}
                    {clear ? " → " + next.addressDraft + " ⚠ Data" : ""}
                    {conflict ? (zh ? " 宽度冲突" : " Width conflict") : ""}
                  </td>
                  {keys.map((k) => {
                    const a =
                      k === "name" || k === "dataType"
                        ? row[k]
                        : row.definition?.[k];
                    const b =
                      k === "name" || k === "dataType"
                        ? next[k]
                        : next.definition?.[k];
                    return (
                      <td key={k}>
                        {select && next.definition?.id && (
                          <input
                            type="checkbox"
                            aria-label={row.addressDraft + " " + k}
                            checked={picks?.get(row.rowId)?.has(k) ?? false}
                            onChange={() => toggle(row.rowId, k)}
                          />
                        )}
                        {a}
                        {a !== b && <strong> → {b ?? "–"}</strong>}
                        {row.definition?.overrides?.includes(k) ? " *" : ""}
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {rows.length > 50 && (
        <>
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            ←
          </button>{" "}
          {page + 1}/{Math.ceil(rows.length / 50)}{" "}
          <button
            disabled={(page + 1) * 50 >= rows.length}
            onClick={() => setPage(page + 1)}
          >
            →
          </button>
        </>
      )}
    </section>
  );
}
export interface Request {
  sheet: RegisterSheet;
  entry: Entry;
  ids?: Set<string>;
  upgrade?: boolean;
}
export default function Preview({
  request,
  close,
}: {
  request: Request;
  close: () => void;
}) {
  const { message } = App.useApp();
  const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
  const { sheet, entry, ids } = request;
  const [mode, setMode] = useState<MatchMode | "custom">("all");
  const [picks, set] = useState<Picks>(
    () => new Map(sheet.rows.map((r) => [r.rowId, new Set<DeviceOverride>()])),
  );
  const changes = useMemo(() => {
    try {
      return request.upgrade
        ? upgrade(entry)
        : [preview(sheet, entry, mode === "custom" ? "all" : mode, ids)];
    } catch (e) {
      return issue(e);
    }
  }, [request, sheet, entry, mode, ids]);
  const [busy, wait] = useState(false);
  async function apply() {
    if (busy) return;
    wait(true);
    try {
      if (
        typeof changes === "string" ||
        !useDevices.getState().entries.includes(entry)
      )
        throw Error("Device unavailable");
      if (request.upgrade)
        await pauseForUpdate(changes, async () => applyUpdates(changes));
      else {
        const change = preview(
          sheet,
          entry,
          mode === "custom" ? "all" : mode,
          ids,
          mode === "custom" ? picks : undefined,
        );
        await pauseForUpdate([change], async () =>
          changeSheet(sheet, change.after),
        );
      }
      close();
    } catch (e) {
      void message.error(issue(e));
      wait(false);
    }
  }
  return (
    <Modal
      open
      width={880}
      confirmLoading={busy}
      closable={!busy}
      title={entry.displayName}
      onCancel={() => {
        if (!busy) close();
      }}
      onOk={apply}
      okButtonProps={{ disabled: typeof changes === "string" }}
      styles={{ body: { maxHeight: "70vh", overflow: "auto" } }}
      {...(request.upgrade
        ? {
            okText: zh ? "统一更新" : "Update All",
            cancelText: zh ? "稍后更新" : "Update Later",
          }
        : {})}
    >
      {!request.upgrade && (
        <Radio.Group value={mode} onChange={(e) => setMode(e.target.value)}>
          <Radio value="all">{zh ? "全部应用" : "Apply all"}</Radio>
          <Radio value="empty">{zh ? "仅填空白" : "Fill blanks"}</Radio>
          <Radio value="custom">{zh ? "自定义字段" : "Custom fields"}</Radio>
          {!sameDevice(entry, sheet.device) && (
            <Radio value="link">{zh ? "仅关联" : "Link only"}</Radio>
          )}
        </Radio.Group>
      )}
      {typeof changes === "string" ? (
        <p role="alert">{changes}</p>
      ) : (
        changes.map((c) => (
          <Diff
            key={c.before.sheetId}
            change={c}
            picks={picks}
            select={mode === "custom" ? set : undefined}
            ids={ids}
          />
        ))
      )}
    </Modal>
  );
}
