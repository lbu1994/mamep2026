import { Button, Popover } from "antd";
import { useEffect, useRef } from "react";
import type { RegisterRow } from "@mamep2026/domain";
import { enumValues, local } from "@mamep2026/register-table";
import { findRow, openManager, useDevices } from "./state";
import { useAppStore } from "../../state/app-store";
import { reference } from "./reference";

export default function Detail({
  row,
  close,
}: {
  row: RegisterRow;
  close: () => void;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    function outside(e: Event) {
      if (
        e.target instanceof Node &&
        !marker.current?.parentElement?.contains(e.target) &&
        !(e.target instanceof Element && e.target.closest(".device-detail"))
      )
        close();
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", key);
    };
  }, [close]);
  const index = findRow(
    row.rowId,
    useAppStore.getState().workspace.sheets,
  )?.index;
  const item = index?.byId.get(row.definition?.id ?? "");
  if (!index || !item) return null;
  const zh = index.language === "zh-CN",
    r = item.register,
    text = local(index.device, index.language);
  const entry = useDevices
    .getState()
    .entries.find(
      (e) =>
        e.deviceId === index.binding.deviceId &&
        e.pluginId === index.binding.pluginId,
    );
  const values = Object.entries(enumValues(index.device, r) ?? {});
  const content = (
    <section
      className="device-detail"
      onMouseLeave={() => {
        if (!marker.current?.parentElement?.contains(document.activeElement))
          close();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <header>
        <strong>{item.name}</strong>
        <Button
          size="small"
          type="text"
          aria-label={zh ? "关闭" : "Close"}
          onClick={close}
        >
          ×
        </Button>
      </header>
      <code>
        {item.address} · {item.dataType} {r.unit}
      </code>
      <p>{text(r.description)}</p>
      <p>{reference(item)}</p>
      {row.definition?.overrides?.map((key) => {
        const current =
          key === "name" || key === "dataType"
            ? row[key]
            : row.definition?.[key];
        const original =
          key === "name" || key === "dataType"
            ? item[key]
            : (r[key] ?? (key === "unit" ? undefined : index.device[key]));
        return (
          <div key={key}>
            {key} · {zh ? "当前" : "Current"} {current ?? "–"} /{" "}
            {zh ? "设备" : "Device"} {original ?? "–"}
          </div>
        );
      })}
      {values.map(([value, name]) => (
        <div
          key={value}
          data-current={
            row.registerValues?.length === 1
              ? String(row.registerValues[0]?.value) === value
              : row.cellText === value
          }
        >
          {value} · {text(name)}
        </div>
      ))}
      {entry && (
        <Button
          type="link"
          onClick={() => {
            close();
            openManager(entry.key, undefined, r.id);
          }}
        >
          {zh ? "查看完整设备资料" : "Open full definition"}
        </Button>
      )}
    </section>
  );
  return (
    <Popover open placement="bottomLeft" content={content}>
      <span ref={marker} className="device-anchor" />
    </Popover>
  );
}
