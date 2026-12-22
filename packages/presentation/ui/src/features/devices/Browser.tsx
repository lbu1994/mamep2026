import { BrowserFilters } from "./BrowserFilters";
import {
  CloseOutlined,
  DownOutlined,
  RightOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import {
  useLayoutEffect,
  useCallback,
  useState,
  useRef,
  useMemo,
  useEffect,
} from "react";
import { feedback, openDeviceSettings } from "./feedback";
import { focusTableMenu } from "./state";
import { App, Button, Checkbox } from "antd";
import { type SheetId } from "@mamep2026/domain";
import type { DeviceItem, DeviceIndex } from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
import { issue, useDevices } from "./state";
import { categoryTree, visibleTree } from "./tree";
import { addItems } from "./changes";

const lineHeight = 48;

export default function Browser({ sheetId }: { sheetId: SheetId }) {
  const index = useDevices((s) => s.indexes.get(sheetId)),
    error = useDevices((s) => s.error);
  const type = useAppStore(
    (s) => s.workspace.sheets.find((x) => x.sheetId === sheetId)?.type,
  );
  const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
  const available = useDevices((s) =>
    s.entries.some((e) => type && e.types.includes(type)),
  );
  const title = zh ? "寄存器浏览器" : "Register Browser";
  function close() {
    useDevices.setState({ panel: undefined });
    focusTableMenu();
  }
  return (
    <aside
      id="register-browser"
      aria-label={title}
      className="device-browser"

      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          !e.defaultPrevented &&
          !e.nativeEvent.isComposing
        )
          close();
      }}
    >
      <header>
        <div>
          <h2>{title}</h2>
          <small>
            {index?.binding.displayName} {index?.binding.version}
          </small>
        </div>
        <button
          aria-label={zh ? "关闭" : "Close"}
          className="device-icon"
          onClick={close}
        >
          <CloseOutlined aria-hidden />
        </button>
      </header>
      {index ? (
        <Results
          key={JSON.stringify([sheetId, type, index.binding])}
          index={index}
          sheetId={sheetId}
        />
      ) : (
        <p className="device-empty" role="status">
          {error || (zh ? "请先选择设备" : "Select a device first.")}
          <Button
            type="link"
            onClick={() =>
              available
                ? useDevices.setState({ picker: sheetId })
                : openDeviceSettings()
            }
          >
            {available
              ? zh
                ? "选择设备"
                : "Select device"
              : zh
                ? "管理插件"
                : "Manage plugins"}
          </Button>
        </p>
      )}
    </aside>
  );
}
// Retain the last panel while a definition is open in Device Manager.
let saved:
  | {
      key: string;
      query: string;
      sort: string;
      review: boolean;
      selected: Set<string>;
      collapsed: Set<string>;
      offset: number;
    }
  | undefined;
function Results({ sheetId, index }: { sheetId: SheetId; index: DeviceIndex }) {
  const zh = index.language === "zh-CN";

  const key = JSON.stringify([sheetId, index.binding]);
  const [startView] = useState(() => (saved?.key === key ? saved : undefined));
  const [query, search] = useState(startView?.query ?? ""),
    [sort, order] = useState(startView?.sort ?? "");
  const [selected, select] = useState(startView?.selected ?? new Set<string>()),
    [collapsed, fold] = useState(startView?.collapsed ?? new Set<string>());
  const [review, showChosen] = useState(startView?.review ?? false);
  const tree = useMemo(() => categoryTree(index, sort), [index, sort]);
  const chosen = useMemo(
    () => tree.all.filter((i) => selected.has(i.register.id)),
    [tree, selected],
  );
  const { lines, items } = useMemo(
    () =>
      review
        ? visibleTree(
            { ...tree.root, children: [], items: chosen },
            null,
            new Set(),
          )
        : visibleTree(
            tree.root,
            query ? new Set(index.search(query)) : null,
            collapsed,
          ),
    [tree, index, query, collapsed, review, chosen],
  );
  const [offset, scroll] = useState(startView?.offset ?? 0);
  const start = Math.max(0, Math.floor(offset / lineHeight) - 5);
  const visible = useMemo(
    () => new Set(items.map((i) => i.register.id)),
    [items],
  );
  const list = useRef<HTMLDivElement>(null),
    dragRef = useRef<DeviceItem[]>([]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = startView?.offset ?? 0;
  }, [startView]);
  useEffect(() => {
    saved = { key, query, sort, review, selected, collapsed, offset };
  }, [key, query, sort, review, selected, collapsed, offset]);
  const add = useInsertion(sheetId, index, list, dragRef);
  function reset() {
    scroll(0);
    if (list.current) list.current.scrollTop = 0;
  }
  return (
    <>
      <BrowserFilters
        {...{ zh, query, sort, review, reset, order, showChosen, search }}
        count={chosen.length}
      />
      <div
        ref={list}
        className="device-tree"
        onScroll={(e) => scroll(e.currentTarget.scrollTop)}
      >
        {!lines.length && (
          <p className="device-empty" role="status">
            {zh
              ? review
                ? "尚未选择寄存器"
                : "没有匹配项，请调整搜索条件"
              : review
                ? "No registers selected."
                : "No registers match this search."}
          </p>
        )}
        <div
          style={{ height: lines.length * lineHeight, position: "relative" }}
        >
          {lines.slice(start, start + 70).map((line, i) => (
            <BrowserLine
              key={start + i}
              line={line}
              position={start + i}
              stride={index.stride}
              query={query}
              selected={selected}
              select={select}
              collapsed={collapsed}
              fold={fold}
              dragRef={dragRef}
              chosen={chosen}
              sheetId={sheetId}
              add={add}
            />
          ))}
        </div>
      </div>
      <footer>
        <span role="status">
          {zh ? "已选" : "Selected"} {chosen.length} ·{" "}
          {chosen.filter((i) => !visible.has(i.register.id)).length}{" "}
          {zh ? "隐藏" : "hidden"}
        </span>
        <Button
          type="link"
          size="small"
          disabled={!chosen.length}
          onClick={() => {
            select(new Set());
            showChosen(false);
            reset();
          }}
        >
          {zh ? "清空选择" : "Clear selection"}
        </Button>
        <Button
          type="primary"
          block
          className="device-add"
          disabled={!chosen.length}
          onClick={() => add(chosen)}
          icon={<PlusOutlined aria-hidden />}
        >
          {zh
            ? "添加 " + chosen.length + " 个寄存器"
            : "Add " +
              chosen.length +
              (chosen.length === 1 ? " register" : " registers")}
        </Button>
      </footer>
    </>
  );
}
function useInsertion(
  sheetId: SheetId,
  index: DeviceIndex,
  list: React.RefObject<HTMLDivElement | null>,
  dragRef: React.RefObject<DeviceItem[]>,
) {
  const { message } = App.useApp();
  const add = useCallback(
    (values: DeviceItem[], pos?: number) => {
      const sheet = useAppStore
        .getState()
        .workspace.sheets.find((s) => s.sheetId === sheetId);
      if (!sheet || !values.length) return;
      try {
        const rows = addItems(sheet, index, values, pos);
        feedback(
          message,
          index.language === "zh-CN"
            ? "已添加 " + rows.length + " 项到「" + sheet.name + "」"
            : "Added " + rows.length + " to " + sheet.name,
          { sheetId, rows },
        );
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
      if (!dragRef.current.length) return;
      e.preventDefault();
      clear();
      line =
        e.target instanceof Element ? e.target.closest("[data-row-key]") : null;
      line?.classList.add("device-line");
    };
    const drop = (e: DragEvent) => {
      if (!dragRef.current.length) return;
      e.preventDefault();
      const key = line?.dataset.rowKey;
      const pos = useAppStore
        .getState()
        .workspace.sheets.find((s) => s.sheetId === sheetId)
        ?.rows.findIndex((r) => r.rowId === key);
      add(dragRef.current, pos !== undefined && pos >= 0 ? pos : undefined);
      dragRef.current = [];
      clear();
    };
    target.addEventListener("dragover", over);
    target.addEventListener("dragleave", clear);
    target.addEventListener("drop", drop);
    return () => {
      clear();
      dragRef.current = [];
      target.removeEventListener("dragover", over);
      target.removeEventListener("dragleave", clear);
      target.removeEventListener("drop", drop);
    };
  }, [sheetId, index, list, dragRef, add]);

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
function BrowserLine({
  line,
  position,
  stride,
  query,
  selected,
  select,
  collapsed,
  fold,
  dragRef,
  chosen,
  sheetId,
  add,
}: {
  line: ReturnType<typeof visibleTree>["lines"][number];
  position: number;
  stride: number;
  query: string;
  selected: Set<string>;
  select: (selection: Set<string>) => void;
  collapsed: Set<string>;
  fold: (collapsed: Set<string>) => void;
  dragRef: React.RefObject<DeviceItem[]>;
  chosen: DeviceItem[];
  sheetId: SheetId;
  add: (items: DeviceItem[]) => void;
}) {
  const { node, depth, item, items: group } = line;
  const checked = group.every((v) => selected.has(v.register.id));
  const partial = !checked && group.some((v) => selected.has(v.register.id));
  const title = item
    ? [
        item.name,
        item.address,
        item.dataType,
        item.register.unit,
        item.description,
      ]
        .filter(Boolean)
        .join(" · ")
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
      className="device-node"
      data-kind={item ? "register" : "group"}
      data-checked={checked}
      style={{
        top: position * lineHeight,
        height: lineHeight,
        paddingInlineStart: Math.min(depth, 5) * 12 + 6,
      }}
      draggable
      onDragStart={(e) => {
        dragRef.current = item && checked ? chosen : group;
        e.dataTransfer.setData("application/x-mamep-register", sheetId);
      }}
      onDragEnd={() => {
        dragRef.current = [];
      }}
    >
      {!item && (
        <button
          className="device-icon"
          aria-label={node.title}
          aria-expanded={!!query || !collapsed.has(node.id)}
          disabled={!!query}
          onClick={() => {
            const s = new Set(collapsed);
            if (!s.delete(node.id)) s.add(node.id);
            fold(s);
          }}
        >
          {collapsed.has(node.id) && !query ? (
            <RightOutlined aria-hidden />
          ) : (
            <DownOutlined aria-hidden />
          )}
        </button>
      )}
      <Checkbox
        checked={checked}
        indeterminate={partial}
        aria-label={title}
        onChange={toggle}
      >
        {item ? (
          <span className="device-register" onDoubleClick={() => add(group)}>
            <span title={title}>
              {highlight(item.name, query)}
              {alias && (
                <>
                  {" "}
                  <mark>{alias}</mark>
                </>
              )}
            </span>
            <small>
              <code>
                {highlight(String(item.address), query)}
                {item.count > 1
                  ? "–" + (item.address + (item.count - 1) * stride)
                  : ""}
              </code>
              {item.dataType} {item.register.unit}
            </small>
          </span>
        ) : (
          <span className="device-group-name" title={title}>
            {highlight(node.title, query)}
            <small>{group.length}</small>
          </span>
        )}
      </Checkbox>
    </div>
  );
}

function highlight(label: string, query: string) {
  const position = label.toLowerCase().indexOf(query.toLowerCase());
  if (!query || position < 0) return label;
  return (
    <>
      {label.slice(0, position)}
      <mark>{label.slice(position, position + query.length)}</mark>
      {label.slice(position + query.length)}
    </>
  );
}
