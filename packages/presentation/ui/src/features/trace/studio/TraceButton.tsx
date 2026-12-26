import { useState } from "react";
import Button from "antd/es/button";
import Dropdown from "antd/es/dropdown";
import Modal from "antd/es/modal";
import { DownOutlined, LineChartOutlined } from "@ant-design/icons";
import type { SheetId, TraceProfile } from "@mamep2026/domain";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../state/app-store";
import { newWindow, openProfile, editProfile, fullDesk } from "./registry";

export function TraceButton({ sheetId }: { sheetId: SheetId }) {
  const { t } = useTranslation();
  const profiles =
    useAppStore((s) => s.workspace.sheets.find((p) => p.sheetId === sheetId)?.traceProfiles) ?? [];
  const full = useAppStore(fullDesk) || profiles.length >= 128;
  const [target, set] = useState<TraceProfile | null>(null);
  const [name, rename] = useState("");
  const [remove, ask] = useState(false);
  const items = profiles.map((p) => ({
    key: p.id,
    label: p.name + " · " + t(p.open ? "trace.opened" : "trace.closed"),
    children: [
      {
        key: "open" + p.id,
        label: t(p.open ? "trace.focus" : "trace.reopen"),
        disabled: !p.open && full,
        onClick: () => openProfile(p),
      },
      ...[false, true].map((deleting) => ({
        key: String(deleting) + p.id,
        danger: deleting,
        disabled: deleting && p.open,
        label: t(deleting ? "trace.deleteProfile" : "trace.rename"),
        onClick: () => {
          ask(deleting);
          set(p);
          rename(p.name);
        },
      })),
    ],
  }));
  return (
    <div style={{ display: "inline-flex" }}>
      <Button
        title={t(full ? "trace.windowLimit" : "trace.newWindow")}
        aria-label={t("trace.newWindow")}
        disabled={full}
        data-testid="new-trace"
        icon={<LineChartOutlined />}
        onClick={() => newWindow(sheetId)}
      >
        Trace
      </Button>
      <Dropdown trigger={["click"]} disabled={!items.length} menu={{ items }}>
        <Button aria-label={t("trace.profiles")} icon={<DownOutlined />} disabled={!items.length} />
      </Dropdown>
      {target && (
        <Modal
          cancelText={t("connection.cancel")}
          open
          rootClassName="ts-modal"
          title={t(remove ? "trace.deleteProfile" : "trace.rename")}
          okButtonProps={{ danger: remove, disabled: !name.trim() }}
          okText={t(remove ? "trace.deleteProfile" : "trace.apply")}
          onCancel={() => set(null)}
          onOk={() => {
            if (!remove || !profiles.find((p) => p.id === target.id)?.open)
              editProfile(target.id, remove ? null : { name: name.trim() });
            set(null);
          }}
        >
          {remove ? (
            target.name
          ) : (
            <div className="ts-dialog">
              <input
                autoFocus
                aria-label={t("trace.name")}
                maxLength={80}
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
