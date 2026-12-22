import { Checkbox } from "antd";
import type { DeviceOverride, RegisterSheet } from "@mamep2026/domain";
import type { differences } from "./changes";
const keys: DeviceOverride[] = [
  "name",
  "dataType",
  "unit",
  "byteOrder",
  "wordOrder",
];
type Picks = Map<string, Set<DeviceOverride>>;
export function FieldTable({
  proposed,
  rows,
  title,
  picks,
  select,
  zh,
}: {
  rows: ReturnType<typeof differences>;
  proposed: Map<string, RegisterSheet["rows"][number]>;
  title: string;
  picks: Picks | undefined;
  select: ((picks: Picks) => void) | undefined;
  zh: boolean;
}) {
  function toggle(id: string, key: DeviceOverride) {
    const next = new Map(picks),
      fields = new Set(next.get(id));
    if (fields.has(key)) fields.delete(key);
    else fields.add(key);
    next.set(id, fields);
    select?.(next);
  }

  const labels = zh
    ? ["名称", "数据类型", "单位", "字节序", "字序"]
    : ["Name", "Data type", "Unit", "Byte order", "Word order"];

  return (
    <div className="device-diff-scroll">
      <table className="device-diff" aria-label={title}>
        <thead>
          <tr>
            <th scope="col">{zh ? "地址" : "Address"}</th>
            {labels.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row, next, clear, conflict }) => (
            <tr key={row.rowId}>
              <td>
                {row.addressDraft}
                {clear && (
                  <>
                    {" "}
                    → {next.addressDraft}{" "}
                    <strong role="note">
                      {zh ? "清空数据" : "Clear Data"}
                    </strong>
                  </>
                )}
                {row.pollingEnabled && !next.pollingEnabled && (
                  <strong role="note">
                    {zh ? " 暂停轮询" : " Pause polling"}
                  </strong>
                )}
                {row.registerCount !== next.registerCount && (
                  <strong role="note">
                    {zh ? " 重建子行" : " Rebuild words"}
                  </strong>
                )}
                {conflict ? (zh ? " 宽度冲突" : " Width conflict") : ""}
              </td>
              {keys.map((k, column) => {
                const a =
                  k === "name" || k === "dataType"
                    ? row[k]
                    : row.definition?.[k];
                const suggestion = proposed.get(row.rowId) ?? next;
                const b =
                  k === "name" || k === "dataType"
                    ? suggestion[k]
                    : suggestion.definition?.[k];
                return (
                  <td key={k}>
                    <div className="device-field">
                      {select && suggestion.definition?.id && (
                        <Checkbox
                          aria-label={row.addressDraft + " " + labels[column]}
                          checked={picks?.get(row.rowId)?.has(k) ?? false}
                          onChange={() => toggle(row.rowId, k)}
                        />
                      )}
                      <span>
                        {a || "–"}
                        {row.definition?.overrides?.includes(k) && (
                          <abbr title={zh ? "手动覆盖" : "Overridden"}> *</abbr>
                        )}
                        {a !== b &&
                          (select && !picks?.get(row.rowId)?.has(k) ? (
                            <small>
                              {" "}
                              ({zh ? "可选" : "Available"} {b || "–"})
                            </small>
                          ) : (
                            <strong> → {b || "–"}</strong>
                          ))}
                      </span>
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
