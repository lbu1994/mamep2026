import { useRef, useState } from "react";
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
import { SheetGlyph } from "../../../assets/SidebarGlyph";
import { useOverlayClose } from "../../../shared/overlay/overlay-close";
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
  const [choosing, setChoosing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const reason = !sheets.length
    ? t("trace.selectSheet")
    : full
      ? t("trace.windowLimit")
      : sheets.every((sheet) => (profiles.get(sheet.sheetId)?.length ?? 0) >= MAX_TRACE_PROFILES)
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
          ref={trigger}
          type="text"
          size="small"
          className="sheet-sidebar__options"
          title={reason ?? t("trace.chooseSource")}
          aria-label={t("trace.newWindow")}
          aria-haspopup="dialog"
          disabled={reason !== null}
          data-testid="new-trace"
          icon={<PlusOutlined />}
          onClick={() => setChoosing(true)}
        />
      </div>
      {choosing && (
        <TraceSourceDialog
          sheets={sheets}
          currentSheet={currentSheet}
          reason={reason}
          onCancel={() => {
            setChoosing(false);
            // Return focus after the modal releases its focus trap.
            requestAnimationFrame(() => trigger.current?.focus());
          }}
          onOpen={() => {
            setChoosing(false);
            onOpen();
          }}
        />
      )}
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

function TraceSourceDialog({
  sheets,
  currentSheet,
  onOpen,
  reason,
  onCancel,
}: TraceSidebarProps & { reason: string | null; onCancel: () => void }) {
  const { t } = useTranslation();
  useOverlayClose(true, onCancel);
  const tables = useAppStore((s) => s.workspace.sheets);
  const tcp = useAppStore(
    (s) => s.connectionState === "connected" && s.host?.getCommProperties().protocol === "tcp",
  );
  const byId = new Map(tables.map((sheet) => [sheet.sheetId, sheet]));
  const sources = sheets.map(({ sheetId }, index) => ({
    sheet: byId.get(sheetId),
    current: sheetId === currentSheet?.sheetId,
    position: index + 1,
  }));
  sources.sort((a, b) => Number(b.current) - Number(a.current));
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of sheets) {
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }
  return (
    <Modal
      open
      centered
      width={460}
      className="trace-source-dialog"
      title={t("trace.newWindow")}
      onCancel={onCancel}
      footer={
        <Button shape="round" onClick={onCancel}>
          {t("connection.cancel")}
        </Button>
      }
    >
      <p className="trace-source-hint">{reason ?? t("trace.sourceHint")}</p>
      <div className="trace-sources">
        {sources.map(({ sheet, current, position }) => {
          if (!sheet) return null;
          const limited = (sheet.traceProfiles?.length ?? 0) >= MAX_TRACE_PROFILES;
          return (
            <button
              type="button"
              key={sheet.sheetId}
              className="trace-source"
              disabled={reason !== null || limited}
              onClick={() => {
                if (newWindow(sheet.sheetId, t("sidebar.trace"))) onOpen();
              }}
            >
              <SheetGlyph type={sheet.type} />
              <span className="trace-source__details">
                <strong>
                  {sheet.name.trim() || t("table.sheet")}
                  {(!sheet.name.trim() || duplicates.has(sheet.name)) && ` #${position}`}
                </strong>{" "}
                <span>
                  {t(tcp ? "table.unitIdLabel" : "table.slaveAddressLabel")} {sheet.slaveAddress}
                  {" · "}
                  {t("table.rowCount", { count: sheet.rows.length })}
                </span>{" "}
                {limited && <span>{t("trace.profileLimit")}</span>}
              </span>{" "}
              {current && <b>{t("trace.currentTable")}</b>}
              {!limited && <PlusOutlined aria-hidden />}
            </button>
          );
        })}
      </div>
    </Modal>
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
