import { useOverlayClose } from "../../../../shared/overlay/overlay-close";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ThunderboltOutlined,
  CloseOutlined,
  FolderOpenOutlined,
  SaveOutlined,
  DeleteOutlined,
  AimOutlined,
} from "@ant-design/icons";
import Modal from "antd/es/modal";
import type { Capture } from "../capture";
import type { View } from "../useView";
import { time } from "../channels";
import type { Shot } from "./session";
import type { TriggerInfo } from "../history/archive";
import { TriggerDialog } from "./TriggerDialog";
import "./trigger.css";

function label(state: string) {
  return "trace.tr" + state.charAt(0).toUpperCase() + state.slice(1);
}
export function TriggerButton({ capture, view }: { capture: Capture; view: View }) {
  const { t } = useTranslation();
  const { triggerDialog: open, setTriggerDialog: overlay } = view;
  const session = capture.trigger;
  const show = () => view.showPanel("records");
  const state = session.locked || session.shots.length ? label(session.state) : "trace.trButton";
  return (
    <div className="tt-tools">
      {!capture.archive && (
        <button
          title={t("trace.triggerTitle")}
          aria-label={t("trace.triggerTitle")}
          aria-pressed={session.locked}
          onClick={() => overlay(true)}
        >
          <ThunderboltOutlined />
          <span className="tt-caption">{t(state)}</span>
        </button>
      )}
      {(session.locked || session.shots.length > 0 || view.event) && (
        <button
          aria-label={t("trace.trRecords")}
          title={t("trace.trRecords")}
          aria-pressed={view.panel === "records"}
          onClick={() => (view.panel === "records" ? view.showPanel(null) : show())}
        >
          <AimOutlined />
          {view.event ? 1 : session.shots.length}
        </button>
      )}
      {open && <TriggerDialog capture={capture} close={() => overlay(false)} show={show} />}
    </div>
  );
}
function Details({ info }: { info: TriggerInfo }) {
  const { t } = useTranslation();
  const { a, b, timed } = info;
  return (
    <>
      <span className="tt-stamp">
        A #{a.no} · {time(a.timestamp)}
      </span>
      <span className="tt-stamp">
        B #{b.no} · {time(b.timestamp)}
      </span>
      <span>
        {t("trace.trActual")} #{info.first} – #{info.last}
      </span>
      <span>
        {t("trace.trExpected")} −{info.expectedBefore} / +{info.expectedAfter}{" "}
        {timed ? "ms" : t("trace.points")}
      </span>
      {info.forced && <em>{t("trace.trForced")}</em>}
      {info.short && <em>{t("trace.trEarly")}</em>}
      {info.partial && <em>{t("trace.trPartial")}</em>}
    </>
  );
}
function Record({ shot, capture }: { shot: Shot; capture: Capture }) {
  const { t } = useTranslation();
  const [ask, confirm] = useState(false);
  useOverlayClose(ask, () => confirm(false));
  const tr = capture.trigger;
  const busy = shot.state === "collecting" || shot.state === "saving";
  const save = t(shot.state === "failed" ? "trace.trRetry" : "trace.archiveSave");
  return (
    <article>
      <b title={shot.name + ".mtrace"}>T{String(shot.info.ordinal).padStart(4, "0")}</b>
      <Details info={shot.info} />
      <strong>{t(label(shot.state === "collecting" ? "post" : shot.state))}</strong>
      <div>
        <button
          title={t("trace.trOpen")}
          aria-label={t("trace.trOpen")}
          disabled={shot.state === "collecting"}
          onClick={() => tr.open(shot)}
        >
          <FolderOpenOutlined />
        </button>
        <button title={save} aria-label={save} disabled={busy} onClick={() => void tr.save(shot)}>
          <SaveOutlined />
        </button>
        <button
          title={t("trace.trRelease")}
          aria-label={t("trace.trRelease")}
          disabled={busy}
          onClick={() => confirm(true)}
        >
          <DeleteOutlined />
        </button>
      </div>
      {ask && (
        <Modal
          rootClassName="ts-modal"
          open
          title={t("trace.trRelease")}
          okText={t("trace.trRelease")}
          okButtonProps={{ danger: true }}
          cancelText={t("connection.cancel")}
          onCancel={() => confirm(false)}
          onOk={() => tr.remove(shot)}
        >
          {t("trace.trDiscard")}
        </Modal>
      )}
    </article>
  );
}
export function TriggerPanel({ capture, view }: { capture: Capture; view: View }) {
  const { t } = useTranslation();
  const tr = capture.trigger;
  useOverlayClose(true, () => view.showPanel(null));
  return (
    <section className="tt-panel">
      <header>
        <strong>
          {t("trace.trRecords")} · {view.event ? 1 : tr.shots.length}
        </strong>
        {!view.event && <span role="status">{t(label(tr.state))}</span>}
        {tr.rejected > 0 && (
          <em>
            {t("trace.trRejected")} × {tr.rejected}
          </em>
        )}
        {tr.error && <em>{t(tr.error === "budget" ? "trace.trCapacity" : "trace.rec_" + tr.error)}</em>}
        <div>
          {tr.locked && (
            <>
              <button
                aria-label={t("trace.trForce")}
                disabled={!tr.canForce}
                className="ts-primary"
                onClick={() => tr.force()}
              >
                <ThunderboltOutlined />
                {t("trace.trForce")}
              </button>
              <button onClick={() => tr.disarm()}>{t("trace.trDisarm")}</button>
            </>
          )}
          <button aria-label={t("connection.cancel")} onClick={() => view.showPanel(null)}>
            <CloseOutlined />
          </button>
        </div>
      </header>
      {view.event ? (
        <article>
          <Details info={view.event} />
        </article>
      ) : tr.shots.length ? (
        tr.shots.map((s) => <Record key={s.task} shot={s} capture={capture} />)
      ) : (
        tr.locked && <p>{t("trace.trEmpty")}</p>
      )}
    </section>
  );
}
