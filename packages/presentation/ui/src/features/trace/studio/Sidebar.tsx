import { CHANNEL_LIMIT } from "../trace-availability";
import { useTranslation } from "react-i18next";
import { useState, type CSSProperties } from "react";
import { MoreOutlined, PlusOutlined, PauseOutlined, WarningOutlined } from "@ant-design/icons";
import Dropdown from "antd/es/dropdown";
import Modal from "antd/es/modal";
import type { TraceFrame } from "@mamep2026/application";
import type { Capture } from "./capture";
import { color, display, matches, time, type Channel } from "./channels";
import { Editor, Picker } from "./Dialogs";

function ChannelRow({
  c,
  row,
  edit,
  remove,
  rebind,
  capture,
  toggle,
}: {
  c: Channel;
  row: TraceFrame | undefined;
  edit: (c: Channel) => void;
  remove: (c: Channel) => void;
  rebind: (c: Channel) => void;
  capture: Capture;
  toggle: (group: Channel[], visible: boolean) => void;
}) {
  const { t } = useTranslation();
  const { sheet, channels } = capture;
  const cell = row?.cells.get(c.id);
  const broken =
    !capture.archive &&
    !matches(
      c,
      sheet?.rows.find((r) => r.rowId === c.rowId),
    );
  const desc = broken ? t("trace.changed") : !c.enabled ? t("trace.paused") : cell?.error;
  const items = [
    { key: "rebind", label: t("trace.rebind"), disabled: channels.length >= CHANNEL_LIMIT, onClick: () => rebind(c) },
    { key: "edit", label: t("trace.edit"), onClick: () => edit(c) },
    {
      key: "enable",
      label: t(c.enabled ? "trace.disable" : "trace.enable"),
      onClick: () =>
        capture.update(channels.map((other) => (other === c ? { ...c, enabled: !c.enabled } : other))),
    },
    {
      key: "solo",
      label: t("trace.solo"),
      onClick: () => capture.update(channels.map((other) => ({ ...other, visible: c === other }))),
    },
    {
      key: "all",
      label: t("trace.all"),
      onClick: () => toggle(channels, true),
    },
    {
      key: "remove",
      danger: true,
      label: t("trace.remove"),
      onClick: () => remove(c),
    },
  ]
    .filter((item) => !capture.trigger.locked || ["solo", "all"].includes(item.key))
    .filter((item) => !capture.archive || !["rebind", "enable", "remove"].includes(item.key));
  return (
    <Dropdown key={c.id} trigger={["contextMenu"]} menu={{ items }}>
      <div
        className="ts-channel"
        title={desc ?? c.name}
        data-inactive={broken || !c.enabled}
        data-visible={c.visible}
        style={{ "--signal": color(c) } as CSSProperties}
      >
        <label>
          <input type="checkbox" checked={c.visible} onChange={() => toggle([c], !c.visible)} />
          <strong>{c.name}</strong>
        </label>
        <small className="ts-source">
          R{c.address} · {c.type}
        </small>
        <button
          className="ts-value"
          onClick={() => edit(c)}
          title={t("trace.edit") + " · " + display(c, cell) + " " + c.unit}
        >
          {broken ? <WarningOutlined /> : !c.enabled ? <PauseOutlined /> : null}
          <span>{display(c, cell)}</span>
          {c.unit && <small>{c.unit}</small>}
        </button>
        <Dropdown trigger={["click"]} menu={{ items }}>
          <button aria-label={t("trace.edit") + " " + c.name}>
            <MoreOutlined />
          </button>
        </Dropdown>
      </div>
    </Dropdown>
  );
}

export function Sidebar({
  capture,
  row,
  add,
}: {
  capture: Capture;
  row: TraceFrame | undefined;
  add: () => void;
}) {
  const { t } = useTranslation();
  const [binding, rebind] = useState<Channel | null>(null);
  const [editing, edit] = useState<Channel | null>(null);
  const [removing, remove] = useState<Channel | null>(null);
  const { channels, sheet } = capture;
  const groups = [...new Set(channels.map((c) => c.group))].sort((a, b) => a - b);
  function toggle(group: Channel[], visible: boolean) {
    capture.update(channels.map((c) => (group.includes(c) ? { ...c, visible } : c)));
  }
  const item = (c: Channel) => (
    <ChannelRow key={c.id} {...{ c, row, edit, remove, rebind, capture, toggle }} />
  );
  return (
    <aside className="ts-side">
      <header>
        <strong>
          {t("trace.channels")} <small>{channels.length}/{CHANNEL_LIMIT}</small>
        </strong>
        <button
          onClick={add}
          aria-label={t("trace.add")}
          title={t(channels.length >= CHANNEL_LIMIT ? "trace.channelLimit" : "trace.add")}
          disabled={capture.trigger.locked || channels.length >= CHANNEL_LIMIT || !sheet}
        >
          <PlusOutlined />
        </button>
      </header>
      {row && (
        <div className="ts-stamp">
          <span>#{row.no}</span>
          {capture.archive && capture.archive.clock !== "wall" ? "#" + row.no : time(row.timestamp)}
        </div>
      )}
      {groups.map((n) => {
        const group = channels.filter((c) => c.group === n);
        const all = group.every((c) => c.visible);
        const axes = [...new Set(group.map((c) => c.axisId ?? 1))];
        const members =
          axes.length === 1
            ? group.map(item)
            : axes.map((id) => {
                const list = group.filter((c) => (c.axisId ?? 1) === id);
                const checked = list.every((c) => c.visible);
                return (
                  <div key={id}>
                    <label className="ts-tree-axis">
                      <input
                        type="checkbox"
                        checked={checked}
                        ref={(el) => {
                          if (el) el.indeterminate = !checked && list.some((c) => c.visible);
                        }}
                        onChange={() => toggle(list, !checked)}
                      />
                      {t("trace.axisId")} {id}
                    </label>
                    {list.map(item)}
                  </div>
                );
              });
        return groups.length === 1 ? (
          members
        ) : (
          <details key={n} open>
            <summary
              onClick={(e) =>
                e.currentTarget
                  .closest(".ts-window")
                  ?.querySelector('.ts-track[data-group="' + n + '"]')
                  ?.scrollIntoView({ block: "nearest" })
              }
            >
              <input
                type="checkbox"
                aria-label={t("trace.group") + " " + n}
                checked={all}
                ref={(el) => {
                  if (el) el.indeterminate = !all && group.some((c) => c.visible);
                }}
                onChange={() => toggle(group, !all)}
              />
              {t("trace.group")} {n}
            </summary>
            {members}
          </details>
        );
      })}
      {binding && <Picker capture={capture} replace={binding} close={() => rebind(null)} />}
      {editing && <Editor capture={capture} channel={editing} close={() => edit(null)} />}
      {removing && (
        <Modal
          cancelText={t("connection.cancel")}
          rootClassName="ts-modal"
          open
          title={t("trace.remove") + " · " + removing.name}
          okText={t("trace.remove")}
          okButtonProps={{ danger: true }}
          onOk={() => {
            capture.update(channels.filter((c) => c !== removing));
            remove(null);
          }}
          onCancel={() => remove(null)}
        >
          {t("trace.deleteHint")}
        </Modal>
      )}
    </aside>
  );
}
