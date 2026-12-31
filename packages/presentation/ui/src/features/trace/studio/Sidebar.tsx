import { CHANNEL_LIMIT } from "../trace-availability";
import { useTranslation } from "react-i18next";
import { useState, type CSSProperties } from "react";
import {
  MoreOutlined,
  PlusOutlined,
  EyeOutlined,
  EyeInvisibleOutlined,
  MenuFoldOutlined,
} from "@ant-design/icons";
import Dropdown from "antd/es/dropdown";
import Modal from "antd/es/modal";
import type { TraceFrame } from "@mamep2026/application";
import type { Capture } from "./capture";
import { color, display, matches, time, type Channel } from "./channels";
import type { View } from "./useView";
import { Editor, Picker } from "./Dialogs";

function ChannelRow({
  c,
  row,
  edit,
  remove,
  rebind,
  capture,
  assigned,
  toggle,
}: {
  c: Channel;
  row: TraceFrame | undefined;
  edit: (c: Channel) => void;
  remove: (c: Channel) => void;
  rebind: (c: Channel) => void;
  capture: Capture;
  assigned: boolean;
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
  const desc = broken ? t("trace.changed") : !c.enabled ? t("trace.disabledChannel") : cell?.error;
  const unavailable = !!(broken || !c.enabled || cell?.error);
  const value = unavailable ? "—" : display(c, cell);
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
        <button
          className="ts-eye"
          aria-label={c.name + " " + t("trace.visibility")}
          aria-pressed={c.visible}
          title={t("trace.visibility")}
          onClick={() => toggle([c], !c.visible)}
        >
          <span className="ts-tag">{String(channels.indexOf(c) + 1).padStart(2, "0")}</span>
          {c.visible ? <EyeOutlined /> : <EyeInvisibleOutlined />}
        </button>
        <button
          className="ts-info"
          onClick={() => edit(c)}
          disabled={capture.trigger.locked}
          title={t("trace.edit") + " · " + c.name + " · " + value + " " + c.unit}
        >
          <strong>{c.name}</strong>
          <div className="ts-value">
            <span>{value}</span> <small>{c.unit}</small>
          </div>
          <small className="ts-source">
            R{c.address}{" "}
            <em>{desc || (!c.visible ? t("trace.notVisible") : !assigned ? t("trace.unassigned") : "")}</em>
          </small>
          <div className="ts-coeff">
            <span>
              {t("trace.ratio")} <b>×{c.scale}</b>
            </span>
            <span>
              {t("trace.bias")}{" "}
              <b>
                {c.offset > 0 ? "+" : ""}
                {c.offset} {c.unit}
              </b>
            </span>
          </div>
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
  view,
  hide,
}: {
  view: View;
  hide: () => void;
  capture: Capture;
  row: TraceFrame | undefined;
  add: () => void;
}) {
  const { t } = useTranslation();
  const [binding, rebind] = useState<Channel | null>(null);
  const [editing, edit] = useState<Channel | null>(null);
  const [removing, remove] = useState<Channel | null>(null);
  const { channels, sheet } = capture;
  function toggle(group: Channel[], visible: boolean) {
    capture.update(channels.map((c) => (group.includes(c) ? { ...c, visible } : c)));
  }
  const item = (c: Channel) => (
    <ChannelRow
      assigned={view.plots.some((p) => p.left.includes(c.id) || p.right.includes(c.id))}
      key={c.id}
      {...{ c, row, edit, remove, rebind, capture, toggle }}
    />
  );
  return (
    <aside className="ts-side">
      <header>
        <button aria-label={t("trace.channels")} onClick={hide}>
          <MenuFoldOutlined />
        </button>
        <strong>
          {t("trace.channels")}{" "}
          <small>
            {channels.length}/{CHANNEL_LIMIT}
          </small>
        </strong>
        <button
          onClick={add}
          aria-label={t("trace.add")}
          title={t(channels.length >= CHANNEL_LIMIT ? "trace.channelLimit" : "trace.add")}
          disabled={capture.trigger.locked || channels.length >= CHANNEL_LIMIT || !sheet}
        >
          <PlusOutlined />
          {t("trace.addShort")}
        </button>
      </header>
      {row && (
        <div className="ts-stamp">
          <span>
            {view.preview !== null
              ? t("trace.previewPoint")
              : view.selected !== null
                ? t("trace.cursor") + " " + view.active.toUpperCase()
                : view.frozen
                  ? t("trace.frozen")
                  : t("trace.latestPoint")}{" "}
            #{row.no}
          </span>
          {capture.archive && capture.archive.clock !== "wall" ? "#" + row.no : time(row.timestamp)}
        </div>
      )}
      <div className="ts-list">{channels.map(item)}</div>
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
