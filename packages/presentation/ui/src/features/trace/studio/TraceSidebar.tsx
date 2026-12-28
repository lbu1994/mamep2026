import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import Button from "antd/es/button";
import Dropdown from "antd/es/dropdown";
import Input from "antd/es/input";
import Modal from "antd/es/modal";
import {
  LineChartOutlined,
  MoreOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import type { SheetId, TraceProfile } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import {
  editProfile,
  MAX_TRACE_PROFILES,
  newWindow,
  openProfile,
  useTraceWindowsFull,
} from "./registry";
type Sheet = { sheetId: SheetId; name: string };
export type TraceSidebarProps = {
  sheets: readonly Sheet[];
  currentSheet: Sheet | undefined;
  onOpen: () => void;
};

export function TraceSidebar({ sheets, currentSheet, onOpen }: TraceSidebarProps) {
  const { t } = useTranslation();
  // Keep the sidebar independent of register edits and incoming values.
  const profiles = useAppStore(
    useShallow(
      (s) =>
        new Map(
          s.workspace.sheets.map((sheet) => [
            sheet.sheetId,
            sheet.traceProfiles,
          ]),
        ),
    ),
  );
  const full = useTraceWindowsFull();
  const count = currentSheet
    ? (profiles.get(currentSheet.sheetId)?.length ?? 0)
    : 0;
  const reason = !currentSheet
    ? t("trace.selectSheet")
    : full
      ? t("trace.windowLimit")
      : count >= MAX_TRACE_PROFILES
        ? t("trace.profileLimit")
        : null;
  const [dialog, setDialog] = useState<{ id: string; remove: boolean } | null>(
    null,
  );
  const [name, setName] = useState("");
  const target =
    dialog &&
    sheets
      .flatMap((sheet) => profiles.get(sheet.sheetId) ?? [])
      .find((profile) => profile.id === dialog.id);
  function manage(profile: TraceProfile, remove: boolean) {
    setName(profile.name);
    setDialog({ id: profile.id, remove });
  }
  return (
    <section
      className="sheet-sidebar__panel sheet-sidebar__trace"
      aria-label={t("sidebar.trace")}
    >
      <div className="sheet-sidebar__section">
        <span className="sheet-sidebar__section-title">
          {t("sidebar.trace")}
        </span>
        <Button
          type="text"
          size="small"
          className="sheet-sidebar__options"
          title={reason ?? t("trace.newWindow") + " · " + currentSheet?.name}
          aria-label={t("trace.newWindow")}
          disabled={reason !== null}
          data-testid="new-trace"
          icon={<PlusOutlined />}
          onClick={() => {
            if (!currentSheet) return;
            newWindow(currentSheet.sheetId, t("sidebar.trace"));
            onOpen();
          }}
        />
      </div>
      {sheets.map((sheet) =>
        profiles
          .get(sheet.sheetId)
          ?.map((profile) => (
            <TraceItem
              key={profile.id}
              profile={profile}
              sheetName={sheet.name}
              full={full}
              onOpen={onOpen}
              manage={manage}
            />
          )),
      )}
      {dialog && target && (
        <Modal
          open
          title={t(dialog.remove ? "trace.deleteProfile" : "trace.rename")}
          cancelText={t("connection.cancel")}
          okButtonProps={{
            danger: dialog.remove,
            disabled: dialog.remove ? target.open : !name.trim(),
          }}
          okText={t(dialog.remove ? "trace.deleteProfile" : "trace.apply")}
          onCancel={() => setDialog(null)}
          onOk={() => {
            if (dialog.remove ? target.open : !name.trim()) return;
            editProfile(
              target.id,
              dialog.remove ? null : { name: name.trim() },
            );
            setDialog(null);
          }}
        >
          {dialog.remove ? (
            target.name
          ) : (
            <Input
              autoFocus
              aria-label={t("trace.name")}
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Modal>
      )}
    </section>
  );
}

function TraceItem({
  profile,
  sheetName,
  full,
  onOpen,
  manage,
}: {
  profile: TraceProfile;
  sheetName: string;
  full: boolean;
  onOpen: () => void;
  manage: (profile: TraceProfile, remove: boolean) => void;
}) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const disabled = !profile.open && full;
  const label = [
    profile.name,
    sheetName,
    t(profile.open ? "trace.opened" : "trace.closed"),
  ].join(" · ");
  const action = t(
    disabled
      ? "trace.windowLimit"
      : profile.open
        ? "trace.focus"
        : "trace.reopen",
  );
  const menuItems = [
    {
      key: "rename",
      label: t("trace.rename"),
      onClick: () => {
        setMenuOpen(false);
        manage(profile, false);
      },
    },
    {
      key: "delete",
      danger: true,
      disabled: profile.open,
      label: t("trace.deleteProfile"),
      onClick: () => {
        setMenuOpen(false);
        manage(profile, true);
      },
    },
  ];
  return (
    <div className="trace-item" data-open={profile.open}>
      <button
        type="button"
        className="trace-item__open"
        title={label + " · " + action}
        aria-label={label}
        aria-description={action}
        disabled={disabled}
        onClick={() => {
          openProfile(profile);
          onOpen();
        }}
      >
        <LineChartOutlined className="sheet-item__glyph" />
        <span className="trace-item__label">
          <span>{profile.name}</span>
          <small>{sheetName}</small>
        </span>
      </button>
      <Dropdown
        key={`${profile.id}-${profile.open ? "open" : "closed"}`}
        trigger={["click"]}
        open={!disabled && menuOpen}
        onOpenChange={(open) => setMenuOpen(!disabled && open)}
        destroyOnHidden
        transitionName=""
        menu={{ items: menuOpen ? menuItems : [] }}
      >
        <Button
          type="text"
          size="small"
          className="sheet-sidebar__options"
          aria-label={t("trace.profiles", { name: profile.name })}
          icon={<MoreOutlined />}
        />
      </Dropdown>
    </div>
  );
}
