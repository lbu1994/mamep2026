import Listy from "antd/es/listy";
import type { CommunicationLogEntry } from "@mamep2026/logging";
import { CommLogRow } from "./CommLogRow";
import type { usePanelLayout } from "./usePanelLayout";
import type { useLogScroll } from "./useLogScroll";
import type { usePanelActions } from "./useBottomPanel";

export function useCommLogTab(
  panelLayoutModel: ReturnType<typeof usePanelLayout>,
  panelActionsModel: ReturnType<typeof usePanelActions>,
  logScrollModel: ReturnType<typeof useLogScroll>,
) {
  const { logRowHeight, inlineActions, activeTab, commLog, t } = panelLayoutModel;
  const { tabActions } = panelActionsModel;
  const { setCommLogArea, listyRef, commListHeight, handleCommScroll } = logScrollModel;
  const commLogTab = (
    <div
      className="comm-log"
      style={
        {
          "--mamep-log-row-height": `${logRowHeight}px`,
        } as React.CSSProperties
      }
    >
      {!inlineActions && activeTab === "commlog" && tabActions}
      <div ref={setCommLogArea} className="comm-log__area">
        {commLog.length === 0 ? (
          <div className="bottom-panel__empty">{t("panel.noFrames")}</div>
        ) : (
          <Listy<CommunicationLogEntry>
            ref={listyRef}
            virtual
            items={commLog}
            rowKey="seq"
            height={commListHeight}
            onScroll={handleCommScroll}
            classNames={{ root: "comm-log__list log-list" }}
            // antd Listy 的 item 默认带 itemPaddingBlock 纵向 padding，会叠加在 .log-row 高度上
            // 造成实际行高 > itemHeight；覆盖为 0，使行高由 .log-row 决定（= logRowHeight ≈ itemHeight）。
            styles={{ item: { padding: 0, border: 0 } }}
            itemRender={(entry) => <CommLogRow entry={entry} />}
          />
        )}
      </div>
    </div>
  );

  return { commLogTab };
}
