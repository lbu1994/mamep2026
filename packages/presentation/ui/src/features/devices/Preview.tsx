import { FieldTable } from "./FieldTable";
import { PageControls, pageSize } from "./PageControls";
import { useState, useMemo } from "react";
import { feedback } from "./feedback";
import { App, Modal, Radio, Button, Segmented } from "antd";
import {
  type RegisterSheet,
  type DeviceOverride,
  sameDevice,
} from "@mamep2026/domain";
import type { MatchMode } from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
import {
  pauseForUpdate,
  preview,
  differences,
  changeSheet,
  upgrade,
  applyUpdates,
  type Change,
} from "./changes";
import { issue, type Entry, useDevices } from "./state";

type Picks = Map<string, Set<DeviceOverride>>;
export function Diff({
  candidates,
  change,
  picks,
  select,
  ids,
}: {
  change: Change;
  candidates?: Change | undefined;
  picks?: Picks | undefined;
  select?: ((p: Picks) => void) | undefined;
  ids?: Set<string> | undefined;
}) {
  const allRows = useMemo(
    () => differences(change).filter((x) => !ids || ids.has(x.row.rowId)),
    [change, ids],
  );
  const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
  const [page, setPage] = useState(0);
  const [filter, show] = useState(select ? "available" : "changed");
  const proposed = useMemo(
    () => new Map(candidates?.after.rows.map((row) => [row.rowId, row])),
    [candidates],
  );
  const rows = allRows.filter(({ row, next, changed, clear, conflict }) => {
    if (filter === "all") return true;
    if (filter === "risk")
      return (
        clear ||
        conflict ||
        (row.pollingEnabled && !next.pollingEnabled) ||
        (!!row.definition?.overrides?.length && changed)
      );
    return (
      changed ||
      clear ||
      conflict ||
      (filter === "available" && proposed.get(row.rowId)?.definition?.id)
    );
  });
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(rows.length / pageSize) - 1),
  );
  const matched = allRows.filter((x) => x.next.definition?.id).length;
  const metrics = [
    [zh ? "匹配" : "Matched", matched],
    [zh ? "未匹配" : "Unmatched", allRows.length - matched],
    [zh ? "变更" : "Changed", allRows.filter((x) => x.changed).length],
    [
      zh ? "解除" : "Detached",
      allRows.filter((x) => x.row.definition?.id && !x.next.definition?.id)
        .length,
    ],
    [zh ? "清空数据" : "Clear Data", allRows.filter((x) => x.clear).length],
    [
      zh ? "暂停轮询" : "Pause polling",
      allRows.filter((x) => x.row.pollingEnabled && !x.next.pollingEnabled)
        .length,
    ],
  ] as const;
  const from = change.before.device?.version;
  const to = change.after.device?.version;
  return (
    <section className="device-changes">
      <header>
        <strong>{change.before.name}</strong>
        <span>
          {from && from !== to ? from + " → " : ""}
          {to}
        </span>
      </header>
      <dl>
        {metrics.map(([label, count], i) => (
          <div key={label} data-warning={i === 4 && count > 0}>
            <dt>{label}</dt>
            <dd>{count}</dd>
          </div>
        ))}
      </dl>
      {select && (
        <p>
          {zh
            ? "勾选要应用的字段，未勾选的字段保留当前值。"
            : "Check fields to apply. Unchecked fields keep their current values."}
        </p>
      )}
      <Segmented
        value={filter}
        onChange={(v) => {
          show(v);
          setPage(0);
        }}
        options={[
          ...(select
            ? [{ value: "available", label: zh ? "可选字段" : "Available" }]
            : []),
          { value: "changed", label: zh ? "仅看变更" : "Changes" },
          { value: "risk", label: zh ? "潜在影响" : "Impact" },
          { value: "all", label: zh ? "全部" : "All" },
        ]}
      />
      {!rows.length ? (
        <p role="status">
          {zh ? "没有需要变更的寄存器行。" : "No register rows need changes."}
        </p>
      ) : (
        <FieldTable
          key={current}
          proposed={proposed}
          rows={rows.slice(current * pageSize, (current + 1) * pageSize)}
          title={change.before.name}
          picks={picks}
          select={select}
          zh={zh}
        />
      )}
      {rows.length > pageSize && (
        <PageControls
          page={current}
          count={rows.length}
          set={setPage}
          zh={zh}
        />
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
function usePreview(request: Request, close: () => void) {
  const { message } = App.useApp();
  const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
  const { sheet, entry, ids } = request;
  const empty =
    !request.upgrade &&
    !ids &&
    !sheet.device &&
    sheet.rows.every(
      (r) => !r.addressDraft && !r.definition && !r.registers?.length,
    );
  const [mode, setMode] = useState<MatchMode | "custom">(
    empty ? "link" : "all",
  );
  const [picks, set] = useState<Picks>(
    () => new Map(sheet.rows.map((r) => [r.rowId, new Set<DeviceOverride>()])),
  );
  const changes = useMemo(() => {
    try {
      return request.upgrade
        ? upgrade(entry)
        : [
            preview(
              sheet,
              entry,
              mode === "custom" ? "all" : mode,
              ids,
              mode === "custom" ? picks : undefined,
            ),
          ];
    } catch (e) {
      return issue(e);
    }
  }, [request, sheet, entry, mode, ids, picks]);
  const candidates = useMemo(() => {
    if (mode !== "custom") return;
    try {
      return preview(sheet, entry, "all", ids);
    } catch (e) {
      return issue(e);
    }
  }, [mode, sheet, entry, ids]);
  const changed =
    typeof changes === "string"
      ? 0
      : changes.reduce(
          (n, c) => n + differences(c).filter((x) => x.changed).length,
          0,
        );
  const failure =
    typeof changes === "string"
      ? changes
      : typeof candidates === "string"
        ? candidates
        : undefined;
  const [busy, wait] = useState(false);
  async function apply(browse = false) {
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
        const change = changes[0];
        if (!change || failure) throw Error(failure ?? "No preview");
        await pauseForUpdate([change], async () =>
          changeSheet(sheet, change.after),
        );
      }
      close();
      if (browse) useDevices.setState({ panel: sheet.sheetId });
      if (!request.upgrade)
        feedback(
          message,
          mode === "link"
            ? zh
              ? "已关联设备"
              : "Device linked"
            : zh
              ? "已应用 " + changed + " 行变更"
              : "Applied changes to " + changed + " rows",
        );
    } catch (e) {
      void message.error(issue(e));
      wait(false);
    }
  }
  return {
    zh,
    sheet,
    entry,
    ids,
    empty,
    mode,
    setMode,
    picks,
    set,
    changes,
    candidates,
    changed,
    failure,
    busy,
    apply,
  };
}
export default function Preview({
  request,
  close,
}: {
  request: Request;
  close: () => void;
}) {
  const {
    zh,
    sheet,
    entry,
    ids,
    empty,
    mode,
    setMode,
    picks,
    set,
    changes,
    candidates,
    changed,
    failure,
    busy,
    apply,
  } = usePreview(request, close);
  return (
    <Modal
      open
      width={920}
      className="device-preview"
      confirmLoading={busy}
      closable={!busy}
      title={
        (request.upgrade
          ? zh
            ? "更新设备"
            : "Update device"
          : empty
            ? zh
              ? "关联设备"
              : "Link device"
            : zh
              ? "匹配寄存器"
              : "Match registers") +
        " · " +
        entry.displayName
      }
      onCancel={() => {
        if (!busy) close();
      }}
      onOk={() => void apply(empty)}
      footer={
        empty
          ? (_, { OkBtn, CancelBtn }) => (
              <>
                <CancelBtn />
                <Button
                  disabled={busy || !!failure}
                  onClick={() => void apply()}
                >
                  {zh ? "仅关联" : "Link only"}
                </Button>
                <OkBtn />
              </>
            )
          : undefined
      }
      okText={
        empty
          ? zh
            ? "关联并浏览寄存器"
            : "Link and browse"
          : mode === "link" || (!changed && !sameDevice(sheet.device, entry))
            ? zh
              ? "关联设备"
              : "Link device"
            : zh
              ? "应用 " + changed + " 行变更"
              : "Apply " + changed + (changed === 1 ? " change" : " changes")
      }
      okButtonProps={{ disabled: !!failure }}
      styles={{ body: { maxHeight: "70vh", overflow: "auto" } }}
      {...(request.upgrade
        ? {
            okText: zh
              ? "更新 " + changes.length + " 张表格"
              : "Update " + changes.length + " tables",
            cancelText: zh ? "稍后更新" : "Update Later",
          }
        : {})}
    >
      {request.upgrade && (
        <p role="note">
          {zh
            ? "更新关联表格后不能撤销。"
            : "Updating linked tables cannot be undone."}
        </p>
      )}
      {empty && (
        <p>
          {zh
            ? "本表还没有地址。关联后可浏览寄存器，或输入地址自动匹配。"
            : "Link this empty table to browse registers or match addresses as you type."}
        </p>
      )}
      {!empty && !request.upgrade && (
        <Radio.Group value={mode} onChange={(e) => setMode(e.target.value)}>
          <Radio value="all">{zh ? "全部应用" : "Apply all"}</Radio>
          <Radio value="empty">{zh ? "仅填空白" : "Fill blanks"}</Radio>
          <Radio value="custom">{zh ? "自定义字段" : "Custom fields"}</Radio>
          {!sameDevice(entry, sheet.device) && (
            <Radio value="link">{zh ? "仅关联" : "Link only"}</Radio>
          )}
        </Radio.Group>
      )}
      {typeof changes === "string" || typeof candidates === "string" ? (
        <p role="alert">{failure}</p>
      ) : (
        !empty &&
        changes.map((c) => (
          <Diff
            key={c.before.sheetId + mode}
            change={c}
            candidates={candidates}
            picks={picks}
            select={mode === "custom" ? set : undefined}
            ids={ids}
          />
        ))
      )}
    </Modal>
  );
}
