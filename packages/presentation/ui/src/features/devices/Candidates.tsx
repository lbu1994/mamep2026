import { reference } from "./reference";
import { useEffect, useState, useLayoutEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { App, theme } from "antd";
import type { AddressAliasHandlers } from "@mamep2026/plugin-api/host";
import type { RowId } from "@mamep2026/domain";
import {
  formatRegisterAddressRange,
  formatRawValue,
} from "@mamep2026/data-conversion";
import {
  enumValues,
  local,
  type DeviceIndex,
  type DeviceItem,
} from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
import { findRow, issue, useDevices } from "./state";
import { addItems } from "./changes";
interface Option {
  label: string;
  current?: boolean;
  apply: () => void;
}
interface CandidateList {
  options: Option[];
  hint: string;
}
function candidatesFor(
  id: RowId,
  field: string,
  addressAliasId: string | undefined,
  text: string,
  hidden: boolean,
  info: ReturnType<typeof findRow>,
  finish: (value?: string) => void,
  onError: (error: unknown) => void,
): CandidateList {
  const options: Option[] = [];
  let hint = "";
  if (!info || hidden) return { options, hint };
  const { row, sheet, index } = info;
  if (field === "name" || field === "address" || field === "addressAlias") {
    const handlers =
      field === "addressAlias" && addressAliasId
        ? useAppStore.getState().addressAliasResolver(addressAliasId)
        : null;
    if (field !== "addressAlias" || handlers !== null) {
      const bits = sheet.addressLayout?.bits ?? 16;
      let aliasOf: ((item: DeviceItem) => string | undefined) | undefined;
      let matched: DeviceItem[];
      if (handlers !== null) {
        aliasOf = aliasLookup(index, handlers, addressAliasId ?? "", bits);
        matched = matchingAliasItems(index, text, handlers, bits, aliasOf);
      } else matched = index.search(text, 40);
      for (const item of matched) {
        const first =
          aliasOf?.(item) ??
          formatRegisterAddressRange(
            item.address,
            item.count,
            sheet.registerRadix,
            sheet.addressLayout,
          );
        options.push({
          label: [
            first,
            item.name,
            item.dataType,
            item.register.unit,
            reference(item),
          ]
            .filter(Boolean)
            .join(" · "),
          apply() {
            try {
              finish();
              addItems(sheet, index, [item], undefined, id);
            } catch (e) {
              onError(e);
            }
          },
        });
      }
    }
  } else if (field === "data") {
    const item = index.byId.get(row.definition?.id ?? "");
    if (item) {
      hint = reference(item);
      const values = enumValues(index.device, item.register);
      for (const [key, name] of Object.entries(values ?? {})) {
        const value = ["hex", "binary"].includes(row.dataType)
          ? formatRawValue(
              Number(BigInt.asUintN(16, BigInt(key))),
              row.dataType,
            )
          : key;
        const label = value + " · " + local(index.device, index.language)(name);
        if (
          text === row.cellText ||
          label.toLowerCase().includes(text.toLowerCase())
        )
          options.push({
            label,
            current: value === row.cellText,
            apply: () => finish(value),
          });
        if (options.length === 80) break;
      }
    }
  }
  return { options, hint };
}
export default function Candidates({
  id,
  field,
  addressAliasId,
  text,
  input,
  finish,
}: {
  id: RowId;
  field: string;
  addressAliasId?: string | undefined;
  text: string;
  input: HTMLInputElement;
  finish: (value?: string) => void;
}) {
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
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
  const { options, hint } = candidatesFor(
    id,
    field,
    addressAliasId,
    text,
    hidden,
    info,
    finish,
    (error) => void message.error(issue(error)),
  );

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
  const expanded = options.length > 0 || !!hint;
  useCandidateList(input, listRef, listId, expanded, cursor);
  if (!expanded) return null;
  return createPortal(
    <div
      role="listbox"
      ref={listRef}
      id={listId}
      className="device-candidates"
      aria-label={input.getAttribute("aria-label") ?? undefined}
      style={{
        background: token.colorBgElevated,
        color: token.colorText,
        boxShadow: token.boxShadowSecondary,
        borderColor: token.colorBorderSecondary,
      }}
    >
      {hint && <div className="device-reference">{hint}</div>}
      {options.map((opt, i) => (
        <div
          key={i}
          id={listId + "-" + i}
          role="option"
          data-current={opt.current}
          aria-selected={cursor === i}
          onMouseDown={(e) => e.preventDefault()}
          onClick={opt.apply}
        >
          {opt.label}
        </div>
      ))}
    </div>,
    input.closest(".ant-app") ?? document.body,
  );
}
const aliasCaches = new WeakMap<
  DeviceIndex,
  WeakMap<AddressAliasHandlers, Map<string, string | null>>
>();

function aliasLookup(
  index: DeviceIndex,
  handlers: AddressAliasHandlers,
  aliasId: string,
  bits: number,
) {
  let byHandler = aliasCaches.get(index);
  if (byHandler === undefined) {
    byHandler = new WeakMap();
    aliasCaches.set(index, byHandler);
  }
  let cache = byHandler.get(handlers);
  if (cache === undefined) {
    cache = new Map();
    byHandler.set(handlers, cache);
  }
  const values = cache;
  return (item: DeviceItem): string | undefined => {
    const key = `${aliasId}:${bits}:${item.register.id}`;
    if (values.has(key)) return values.get(key) ?? undefined;
    const result = handlers.format(item.address, { bits });
    const value = result.ok ? result.value : null;
    values.set(key, value);
    return value ?? undefined;
  };
}

function matchingAliasItems(
  index: DeviceIndex,
  text: string,
  handlers: AddressAliasHandlers,
  bits: number,
  aliasOf: (item: DeviceItem) => string | undefined,
) {
  const result: DeviceItem[] = [];
  const seen = new Set<string>();
  const add = (item: DeviceItem | undefined) => {
    if (!item || seen.has(item.register.id) || result.length >= 40) return;
    seen.add(item.register.id);
    result.push(item);
  };
  if (text.trim() === "") {
    for (const item of index.search("", 40)) add(item);
    return result;
  }
  const parsed = handlers.parse(text, { bits });
  if (parsed.ok) add(index.byAddress.get(parsed.value));
  for (const item of index.search(text, 40)) add(item);
  if (result.length < 40) {
    const query = text.trim().toLowerCase();
    for (const item of index.items) {
      const alias = aliasOf(item);
      if (alias !== undefined && alias.toLowerCase().includes(query)) add(item);
      if (result.length >= 40) break;
    }
  }
  return result;
}

function useCandidateList(
  input: HTMLInputElement,
  listRef: React.RefObject<HTMLDivElement | null>,
  listId: string,
  expanded: boolean,
  cursor: number,
) {
  useLayoutEffect(() => {
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", String(expanded));
    if (expanded) input.setAttribute("aria-controls", listId);
    return () => {
      for (const attr of [
        "role",
        "aria-autocomplete",
        "aria-expanded",
        "aria-controls",
      ])
        input.removeAttribute(attr);
    };
  }, [input, expanded, listId]);
  useLayoutEffect(() => {
    if (!expanded || cursor < 0) return;
    const id = listId + "-" + cursor;
    input.setAttribute("aria-activedescendant", id);
    document.getElementById(id)?.scrollIntoView({ block: "nearest" });
    return () => input.removeAttribute("aria-activedescendant");
  }, [cursor, expanded, input, listId]);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    function place() {
      if (!list) return;
      const rect = input.getBoundingClientRect();
      const above =
        rect.bottom + 220 > window.innerHeight &&
        rect.top > window.innerHeight - rect.bottom;
      const inline = Math.min(380, window.innerWidth - 16);
      list.style.width = inline + "px";
      list.style.left =
        Math.max(8, Math.min(rect.left, window.innerWidth - inline - 8)) + "px";
      list.style.top = above ? "auto" : rect.bottom + 4 + "px";
      list.style.bottom = above
        ? window.innerHeight - rect.top + 4 + "px"
        : "auto";
      list.style.maxHeight =
        Math.max(
          0,
          Math.min(
            216,
            (above ? rect.top : window.innerHeight - rect.bottom) - 12,
          ),
        ) + "px";
    }
    function onScroll(event: Event) {
      if (event.target !== list) place();
    }
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [expanded, input, listRef]);
}
