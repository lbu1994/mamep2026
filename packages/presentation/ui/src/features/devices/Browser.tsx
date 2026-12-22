import { useCallback, useState, useRef, useMemo, useEffect } from "react";
import { App } from "antd";
import { type SheetId } from "@mamep2026/domain";
import type { DeviceItem, DeviceIndex } from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
import { issue, useDevices } from "./state";
import { categoryTree, visibleTree } from "./tree";
import { addItems } from "./changes";

export default function Browser({ sheetId }: { sheetId: SheetId }) {
  const index = useDevices((s) => s.indexes.get(sheetId)),
    error = useDevices((s) => s.error);
  const type = useAppStore(
    (s) => s.workspace.sheets.find((x) => x.sheetId === sheetId)?.type,
  );
  const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
  const [width, setWidth] = useState(340);
  return (
    <aside className="device-browser" style={{ width }}>
      <header>
        <b>{zh ? "寄存器浏览器" : "Register Browser"}</b>
        <input
          type="range"
          min={260}
          max={700}
          aria-label="Width"
          value={width}
          onChange={(e) => setWidth(+e.target.value)}
        />
        <button
          aria-label="Close"
          onClick={() => useDevices.setState({ panel: undefined })}
        >
          ×
        </button>
      </header>
      {index ? (
        <Results
          key={JSON.stringify([type, index.binding])}
          index={index}
          sheetId={sheetId}
        />
      ) : (
        (error ??
        (zh ? "请先选择可用设备" : "Select an available device first"))
      )}
    </aside>
  );
}
function Results({ sheetId, index }: { sheetId: SheetId; index: DeviceIndex }) {
  const zh = index.language === "zh-CN";

  const [query, search] = useState(""),
    [sort, order] = useState("");
  const [selected, select] = useState(new Set<string>()),
    [collapsed, fold] = useState(new Set<string>());
  const tree = useMemo(() => categoryTree(index, sort), [index, sort]);
  const { lines, items } = useMemo(
    () =>
      visibleTree(
        tree.root,
        query ? new Set(index.search(query)) : null,
        collapsed,
      ),
    [tree, index, query, collapsed],
  );
  const [offset, scroll] = useState(0);
  const start = Math.max(0, Math.floor(offset / 32) - 5);
  const visible = useMemo(
    () => new Set(items.map((i) => i.register.id)),
    [items],
  );
  const chosen = useMemo(
    () => tree.all.filter((i) => selected.has(i.register.id)),
    [tree, selected],
  );
  const list = useRef<HTMLDivElement>(null),
    drag = useRef<DeviceItem[]>([]);
  const add = useInsertion(sheetId, index, list, drag);
  function reset() {
    scroll(0);
    if (list.current) list.current.scrollTop = 0;
  }
  return (
    <>
      <header>
        <input
          aria-label="Search"
          placeholder={zh ? "搜索" : "Search"}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            reset();
          }}
        />
        <select
          value={sort}
          aria-label="Sort"
          onChange={(e) => {
            order(e.target.value);
            reset();
          }}
        >
          {["", "address", "-address", "name", "-name"].map((v, i) => (
            <option key={v} value={v}>
              {
                (zh
                  ? ["默认", "地址 ↑", "地址 ↓", "名称 ↑", "名称 ↓"]
                  : [
                      "Default",
                      "Address ↑",
                      "Address ↓",
                      "Name A–Z",
                      "Name Z–A",
                    ])[i]
              }
            </option>
          ))}
        </select>
      </header>
      <div
        ref={list}
        style={{ flex: 1, overflow: "auto" }}
        onScroll={(e) => scroll(e.currentTarget.scrollTop)}
      >
        {!lines.length && (zh ? "无搜索结果" : "No results")}
        <div style={{ height: lines.length * 32, position: "relative" }}>
          {lines
            .slice(start, start + 70)
            .map(({ node, depth, item, items: group }, i) => {
              const checked = group.every((v) => selected.has(v.register.id));
              const title = item
                ? item.name + "　" + item.address + " · " + item.dataType
                : node.title + " (" + group.length + ")";
              const alias = matchingAlias(query, item);
              function toggle() {
                const next = new Set(selected);
                for (const v of group) {
                  if (checked) next.delete(v.register.id);
                  else next.add(v.register.id);
                }
                select(next);
              }
              return (
                <div
                  key={start + i}
                  className="device-node"
                  style={{ top: (start + i) * 32, paddingLeft: depth * 14 }}
                  draggable
                  onDragStart={(e) => {
                    drag.current = item && checked ? chosen : group;
                    e.dataTransfer.setData(
                      "application/x-mamep-register",
                      sheetId,
                    );
                  }}
                  onDragEnd={() => {
                    drag.current = [];
                  }}
                >
                  {!item && (
                    <button
                      disabled={!!query}
                      onClick={() => {
                        const s = new Set(collapsed);
                        if (!s.delete(node.id)) s.add(node.id);
                        fold(s);
                      }}
                    >
                      {collapsed.has(node.id) && !query ? "▸" : "▾"}
                    </button>
                  )}
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={title}
                    onChange={toggle}
                  />
                  <span
                    title={[title, item?.description].join(" ")}
                    onDoubleClick={() => item && add(group)}
                  >
                    {title} {alias && <mark>{alias}</mark>}
                  </span>
                </div>
              );
            })}
        </div>
      </div>
      <header>
        {zh ? "已选" : "Selected"} {chosen.length} (
        {chosen.filter((i) => !visible.has(i.register.id)).length}{" "}
        {zh ? "隐藏" : "hidden"})
        <button disabled={!chosen.length} onClick={() => add(chosen)}>
          {zh ? "添加" : "Add"}
        </button>
      </header>
    </>
  );
}
function useInsertion(
  sheetId: SheetId,
  index: DeviceIndex,
  list: React.RefObject<HTMLDivElement | null>,
  drag: React.RefObject<DeviceItem[]>,
) {
  const { message } = App.useApp();
  const add = useCallback(
    (values: DeviceItem[], pos?: number) => {
      const sheet = useAppStore
        .getState()
        .workspace.sheets.find((s) => s.sheetId === sheetId);
      if (!sheet || !values.length) return;
      try {
        addItems(sheet, index, values, pos);
      } catch (e) {
        void message.error(issue(e));
      }
    },
    [sheetId, index, message],
  );
  useEffect(() => {
    const target = list.current
      ?.closest(".register-table-wrap")
      ?.querySelector(".register-table-tabs");
    if (!(target instanceof HTMLElement)) return;
    let line: HTMLElement | null = null;
    const clear = () => {
      line?.classList.remove("device-line");
      line = null;
    };
    const over = (e: DragEvent) => {
      if (!drag.current.length) return;
      e.preventDefault();
      clear();
      line =
        e.target instanceof Element ? e.target.closest("[data-row-key]") : null;
      line?.classList.add("device-line");
    };
    const drop = (e: DragEvent) => {
      if (!drag.current.length) return;
      e.preventDefault();
      const key = line?.dataset.rowKey;
      const pos = useAppStore
        .getState()
        .workspace.sheets.find((s) => s.sheetId === sheetId)
        ?.rows.findIndex((r) => r.rowId === key);
      add(drag.current, pos !== undefined && pos >= 0 ? pos : undefined);
      drag.current = [];
      clear();
    };
    target.addEventListener("dragover", over);
    target.addEventListener("dragleave", clear);
    target.addEventListener("drop", drop);
    return () => {
      clear();
      drag.current = [];
      target.removeEventListener("dragover", over);
      target.removeEventListener("dragleave", clear);
      target.removeEventListener("drop", drop);
    };
  }, [sheetId, index, list, drag, add]);

  return add;
}
function matchingAlias(query: string, item?: DeviceItem) {
  const r = item?.register;
  if (!query || !r) return;
  const names = typeof r.name === "string" ? [] : Object.values(r.name);
  return [...(r.aliases ?? []), ...names].find(
    (a) => a !== item?.name && a.toLowerCase().includes(query.toLowerCase()),
  );
}
