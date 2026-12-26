import { useTranslation } from "react-i18next";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import Dropdown from "antd/es/dropdown";
import { useAppStore } from "../../../state/app-store";
import type { View } from "./useView";
import { buildColumns, contains, copyRange, type Selection, type Cell, type Column } from "./table";
import { sample } from "./measurement";
const rowHeight = 32;
export type ValueMode = "value" | "raw" | "both";

function Header({ view, column, select }: { view: View; column: Column; select: () => void }) {
  const ref = useRef({ x: 0, width: 0 });
  return (
    <th onClick={select} style={{ width: view.profile.columnWidths[column.id] }}>
      {column.ink && <span className="ts-dot" style={{ background: column.ink }} />}
      {column.title}
      <span
        className="ts-col-size"
        onPointerDown={(e) => {
          ref.current = { x: e.clientX, width: e.currentTarget.parentElement?.offsetWidth ?? 80 };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={(e) => {
          const current = ref.current;
          const width = Math.max(48, Math.min(1000, current.width + e.clientX - current.x));
          const widths = { ...view.profile.columnWidths, [column.id]: width };
          const known = new Set(view.profile.channels.flatMap((c) => [c.id + "-raw", c.id + "-value"]));
          for (const key of Object.keys(widths))
            if (/-(value|raw)$/.test(key) && !known.has(key)) delete widths[key];
          view.patch({ columnWidths: widths });
        }}
        onClick={(e) => e.stopPropagation()}
      />
    </th>
  );
}
function useSelection(view: View, columns: Column[]) {
  const { t } = useTranslation();
  const [stored, set] = useState<Selection | null>(null);
  const [warning, warn] = useState("");
  const drag = useRef<Cell | null>(null);
  const selected =
    view.frozen && stored && [stored.from.row, stored.to.row].includes(view.selected ?? -1) ? stored : null;
  const lastCol = columns.length - 1,
    first = view.rows[0]?.no ?? 0,
    last = view.rows.at(-1)?.no ?? 0;
  function choose(from: Cell, to: Cell) {
    const a = sample(view.rows, from.row),
      b = sample(view.rows, to.row);
    if (!a || !b) return;
    set({ from, to });
    if (from.row === to.row) view.select(a, "a");
    else view.choose(a, b);
  }
  function start(cell: Cell, extend: boolean) {
    drag.current = extend && selected ? selected.from : cell;
    choose(drag.current, cell.col === 0 ? { ...cell, col: lastCol } : cell);
  }
  async function copy(headers: boolean, full: boolean) {
    if (!selected) return;
    try {
      const text = copyRange(selected, view.rows, columns, headers, full);
      const result = await useAppStore.getState().host?.copyTextToClipboard(text);
      warn(result?.ok ? "" : t("errors.clipboardUnavailable"));
    } catch {
      warn(t("errors.clipboardUnavailable"));
    }
  }
  function keys(e: React.KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key !== "a" && key !== "c") return;
    e.preventDefault();
    e.stopPropagation();
    if (key === "a") choose({ row: first, col: 0 }, { row: last, col: lastCol });
    else void copy(e.shiftKey, true);
  }
  const items = [
    ["copy", false, true],
    ["copyHeader", true, true],
    ["copyDisplay", false, false],
  ] as const;
  return {
    warning,
    keys,
    selected,
    start,
    menu: items.map(([name, header, full]) => ({
      key: name,
      label: t("trace." + name),
      disabled: !selected,
      onClick: () => void copy(header, full),
    })),
    column: (col: number) => choose({ row: first, col }, { row: last, col: col === 0 ? lastCol : col }),
    extend: (cell: Cell) => {
      if (drag.current) choose(drag.current, cell);
    },
    stop: () => {
      drag.current = null;
    },
  };
}
export function Readings({ view }: { view: View }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const [height, setHeight] = useState(420);
  const { rows, selected, frozen } = view;
  const start = Math.max(0, Math.min(rows.length - 1, Math.floor(offset / rowHeight) - 3));
  const page = rows.slice(start, start + Math.ceil(height / rowHeight) + 8);

  const columns = buildColumns(view, t);
  const selection = useSelection(view, columns);
  const program = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const index = selected === null ? -1 : rows.findIndex((r) => r.no === selected);
    if (!frozen) el.scrollTop = el.scrollHeight;
    else if (index >= 0) el.scrollTop = Math.max(0, (index + 1) * rowHeight - height / 2);
    program.current = el.scrollTop;
    setOffset(el.scrollTop);
  }, [rows, selected, height, frozen]);
  return (
    <Dropdown trigger={["contextMenu"]} menu={{ items: selection.menu }}>
      <div
        onKeyDown={selection.keys}
        onPointerUp={selection.stop}
        onPointerCancel={selection.stop}
        className="ts-readings"
        style={
          {
            "--no": view.profile.columnWidths.no ? view.profile.columnWidths.no + "px" : undefined,
          } as CSSProperties
        }
        ref={ref}
        tabIndex={0}
        role="region"
        aria-label={t("trace.data")}
        onScroll={(event) => {
          const node = event.currentTarget;
          if (
            !frozen &&
            node.scrollTop + node.clientHeight + 1 < node.scrollHeight &&
            node.scrollTop + 1 < program.current
          )
            view.freeze();
          setOffset(node.scrollTop);
          program.current = node.scrollTop;
        }}
        onWheel={(e) => {
          if (e.deltaY < 0) view.freeze();
        }}
      >
        {selection.warning && <span role="alert">{selection.warning}</span>}
        <table>
          <thead>
            <tr>
              {columns.map((column, i) => (
                <Header view={view} key={column.id} column={column} select={() => selection.column(i)} />
              ))}
            </tr>
          </thead>
          <tbody>
            <tr aria-hidden>
              <td colSpan={columns.length} style={{ height: start * rowHeight }} />
            </tr>
            {page.map((row) => (
              <tr
                key={row.no}
                aria-selected={row.no === selected}
                data-round={row.no}
                data-found={view.search.hits.some((h) => row.no >= h.first && row.no <= h.last)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter") view.select(row, "a");
                }}
              >
                {columns.map((column, col) => {
                  const cell = { row: row.no, col };
                  return (
                    <td
                      key={column.id}
                      title={column.hint?.(row)}
                      data-mark={selection.selected && contains(selection.selected, cell)}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        if (e.ctrlKey || e.metaKey) {
                          view.select(row, "b");
                          return;
                        }
                        selection.start(cell, e.shiftKey);
                      }}
                      onPointerEnter={(e) => {
                        if (e.buttons === 1) selection.extend(cell);
                        else selection.stop();
                      }}
                    >
                      {column.read(row, false)}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr aria-hidden>
              <td
                colSpan={columns.length}
                style={{ height: Math.max(0, rows.length - start - page.length) * rowHeight }}
              />
            </tr>
          </tbody>
        </table>
      </div>
    </Dropdown>
  );
}
