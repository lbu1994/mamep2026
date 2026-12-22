import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { App, theme } from "antd";
import type { RowId } from "@mamep2026/domain";
import {
  formatRegisterAddressRange,
  formatRawValue,
} from "@mamep2026/data-conversion";
import { enumValues, local } from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
import { findRow, issue, useDevices } from "./state";
import { addItems } from "./changes";
interface Option {
  label: string;
  apply: () => void;
}
export default function Candidates({
  id,
  field,
  text,
  input,
  finish,
}: {
  id: RowId;
  field: string;
  text: string;
  input: HTMLInputElement;
  finish: (value?: string) => void;
}) {
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const [cursor, move] = useState(-1),
    [hidden, hide] = useState(false);
  const [last, remember] = useState(text);
  if (last !== text) {
    remember(text);
    move(-1);
    hide(false);
  }
  useDevices((s) => s.indexes);
  const info = findRow(id, useAppStore.getState().workspace.sheets);
  const options: Option[] = [];
  if (info && !hidden) {
    const { row, sheet, index } = info;
    if (field === "name" || field === "address") {
      for (const item of index.search(text, 40)) {
        const address = formatRegisterAddressRange(
          item.address,
          item.count,
          sheet.registerRadix,
          sheet.addressLayout,
        );
        options.push({
          label: [address, item.name, item.dataType, item.register.unit]
            .filter(Boolean)
            .join(" · "),
          apply() {
            try {
              finish();
              addItems(sheet, index, [item], undefined, id);
            } catch (e) {
              void message.error(issue(e));
            }
          },
        });
      }
    } else if (field === "data") {
      const item = index.byId.get(row.definition?.id ?? "");
      if (item) {
        const values = enumValues(index.device, item.register);
        for (const [key, name] of Object.entries(values ?? {})) {
          const value = ["hex", "binary"].includes(row.dataType)
            ? formatRawValue(
                Number(BigInt.asUintN(16, BigInt(key))),
                row.dataType,
              )
            : key;
          const label =
            value + " · " + local(index.device, index.language)(name);
          if (
            text === row.cellText ||
            label.toLowerCase().includes(text.toLowerCase())
          )
            options.push({ label, apply: () => finish(value) });
          if (options.length === 80) break;
        }
      }
    }
  }

  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (!options.length || e.isComposing) return;
      if (e.key === "Escape") hide(true);
      else if (e.key === "ArrowDown" || e.key === "ArrowUp")
        move(
          (cursor +
            (e.key === "ArrowDown" ? 1 : cursor < 0 ? 0 : -1) +
            options.length) %
            options.length,
        );
      else if (e.key === "Enter" && cursor >= 0) options[cursor]?.apply();
      else return;
      e.preventDefault();
      e.stopPropagation();
    }
    input?.addEventListener("keydown", handle, true);
    return () => input?.removeEventListener("keydown", handle, true);
  });
  if (!input || !options.length) return null;
  const box = input.getBoundingClientRect();
  return createPortal(
    <div
      role="listbox"
      style={{
        position: "fixed",
        left: Math.max(0, Math.min(box.left, window.innerWidth - 360)),
        ...(box.bottom + 210 > window.innerHeight
          ? { bottom: window.innerHeight - box.top }
          : { top: box.bottom }),
        zIndex: 1100,
        background: token.colorBgElevated,
        color: token.colorText,
        borderRadius: 6,
        boxShadow: token.boxShadow,
        width: "min(360px,100vw)",
        maxHeight: 200,
        overflow: "auto",
      }}
    >
      {options.map((opt, i) => (
        <div
          key={i}
          role="option"
          aria-selected={cursor === i}
          ref={(node) => {
            if (node && cursor === i)
              node.scrollIntoView?.({ block: "nearest" });
          }}
          style={{
            padding: 6,
            cursor: "pointer",
            background: cursor === i ? token.colorPrimaryBg : undefined,
          }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={opt.apply}
        >
          {opt.label}
        </div>
      ))}
    </div>,
    document.body,
  );
}
