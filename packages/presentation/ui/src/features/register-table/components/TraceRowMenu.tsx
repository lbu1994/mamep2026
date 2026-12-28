import { LineChartOutlined, PlusOutlined } from "@ant-design/icons";
import type { MenuProps } from "antd/es/menu";
import type { TraceProfile, RowId, SheetId } from "@mamep2026/domain";
import type { TFunction } from "i18next";
import { useAppStore } from "../../../state/app-store";
import { selectedSources, traceTarget } from "../../trace/row-targets";
import { CHANNEL_LIMIT } from "../../trace/trace-availability";
import { CommandLabel } from "./toolbar/CommandLabel";
import type { RowMenuActions } from "./RegisterRowMenu";

type Items = NonNullable<MenuProps["items"]>;

export function traceRowItem(
  t: TFunction,
  sheetId: SheetId,
  ids: readonly RowId[],
  message: RowMenuActions["message"],
): Items[number] {
  const selection = {
    workspaceId: useAppStore.getState().workspace.workspaceId,
    sheetId,
    ids: new Set(ids),
  };
  const source = selectedSources(selection);
  const label = t("trace.addRows") + (ids.length > 1 ? " (" + ids.length + ")" : "");
  const base = {
    key: "add-trace",
    label,
    icon: <LineChartOutlined aria-hidden />,
  };
  if (!source?.rows.size) return { ...base, disabled: true, title: t("trace.unsupportedRows") };

  async function add(profile?: TraceProfile) {
    try {
      const { addTraceRows } = await import("../../trace/add-rows");
      const result = await addTraceRows(selection, profile ?? null, t("sidebar.trace"));
      if ("error" in result) {
        void message?.error(t(result.error, { ...result }));
      } else {
        const skipped = result.duplicates + result.invalid;
        const key = skipped ? "trace.skippedRows" : result.added > 1 ? "trace.addedRows" : "trace.addedRow";
        void message?.success(t(key, { ...result, skipped }));
      }
    } catch (error) {
      void message?.error(error instanceof Error ? error.message : t("trace.missing"));
    }
  }

  const profiles = source.sheet.traceProfiles ?? [];
  const target = (profile?: TraceProfile) => {
    const { reason, needed, free } = traceTarget(source, profile);
    const title = reason ? t(reason, { needed, free }) : (profile?.name ?? "");
    return { disabled: !!reason, title, onClick: () => void add(profile) };
  };
  if (!profiles.length) return { ...base, ...target() };

  const children: Items = [
    {
      key: "new-trace",
      label: t("trace.newWindow"),
      icon: <PlusOutlined aria-hidden />,
      ...target(),
    },
  ];
  for (const open of [true, false]) {
    const group = profiles.filter((p) => p.open === open);
    if (!group.length) continue;
    children.push({ type: "divider" });
    for (const p of group) {
      const action = target(p);
      const count = p.channels.length + "/" + CHANNEL_LIMIT;
      const detail = (open ? "" : t("trace.closed") + " · ") + (action.disabled ? action.title : count);
      children.push({
        key: "trace-" + p.id,
        label: <CommandLabel text={p.name} detail={detail} />,
        icon: <LineChartOutlined aria-hidden />,
        ...action,
      });
    }
  }
  return {
    ...base,
    popupClassName: "register-command-submenu trace-row-targets",
    children,
  };
}
