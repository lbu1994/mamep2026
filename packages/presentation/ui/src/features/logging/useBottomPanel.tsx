import Button from "antd/es/button";
import Dropdown from "antd/es/dropdown";
import Input from "antd/es/input";
import Switch from "antd/es/switch";
import { ClearOutlined, CopyOutlined, DownloadOutlined, MoreOutlined } from "@ant-design/icons";
import { useAppStore } from "../../state/app-store";
import type { BottomPanelProps } from "./BottomPanel";
import { usePanelLayout } from "./usePanelLayout";
import { useLogScroll } from "./useLogScroll";
import { usePanelExport } from "./usePanelExport";
import { useMessagesTab } from "./useMessagesTab";
import { useCommLogTab } from "./useCommLogTab";
import { usePropertiesTab } from "./usePropertiesTab";

export function usePanelActions(
  panelLayoutModel: ReturnType<typeof usePanelLayout>,
  logScrollModel: ReturnType<typeof useLogScroll>,
  panelExportModel: ReturnType<typeof usePanelExport>,
) {
  const { activeTab, t, setSeenCount, setNotes, clearCommLog, host } = panelLayoutModel;
  const { autoScroll, changeAutoScroll } = logScrollModel;
  const { hasContent, handleCopy, handleExport } = panelExportModel;
  const tabActions = (
    <div className="comm-log__toolbar">
      {activeTab === "commlog" && (
        <label className="comm-log__autoscroll">
          <Switch
            size="small"
            checked={autoScroll}
            onChange={changeAutoScroll}
            aria-label={t("panel.autoScroll")}
          />
          {t("panel.autoScroll")}
        </label>
      )}
      {activeTab !== "properties" && (
        <Button
          size="small"
          type="text"
          icon={<ClearOutlined />}
          onClick={() => {
            if (activeTab === "messages") {
              setSeenCount(0);
              useAppStore.getState().clearMessages();
            } else if (activeTab === "notes") setNotes("");
            else clearCommLog();
          }}
        >
          {t("panel.clear")}
        </Button>
      )}
      <Dropdown
        trigger={["click"]}
        menu={{
          items: [
            {
              key: "copy",
              label: t("panel.copy"),
              icon: <CopyOutlined />,
              disabled: !hasContent || host === null,
              onClick: () => void handleCopy(),
            },
            {
              key: "export",
              label: t("panel.export"),
              icon: <DownloadOutlined />,
              disabled: !hasContent || host === null,
              onClick: () => void handleExport(),
            },
          ],
        }}
      >
        <Button
          size="small"
          type="text"
          icon={<MoreOutlined />}
          aria-label={t("table.moreActions")}
        />
      </Dropdown>
    </div>
  );

  return { tabActions };
}

function useNotesTab(
  panelLayoutModel: ReturnType<typeof usePanelLayout>,
  panelActionsModel: ReturnType<typeof usePanelActions>,
) {
  const { t, notes, setNotes, inlineActions, activeTab } = panelLayoutModel;
  const { tabActions } = panelActionsModel;
  const notesTab = (
    <Input.TextArea
      className="bottom-panel__notes"
      aria-label={t("panel.notes")}
      placeholder={t("panel.notesPlaceholder")}
      value={notes}
      onChange={(e) => setNotes(e.target.value)}
    />
  );

  const withActions = (key: string, content: React.ReactNode) => (
    <div className="bottom-panel__tab-content">
      {!inlineActions && activeTab === key && tabActions}
      {content}
    </div>
  );

  return { withActions, notesTab };
}

export function useBottomPanel(props: BottomPanelProps) {
  const panelLayoutModel = usePanelLayout(props);
  const logScrollModel = useLogScroll(panelLayoutModel);
  const panelExportModel = usePanelExport(panelLayoutModel);
  const messagesTabModel = useMessagesTab(panelLayoutModel, panelExportModel);
  const panelActionsModel = usePanelActions(panelLayoutModel, logScrollModel, panelExportModel);
  const commLogTabModel = useCommLogTab(panelLayoutModel, panelActionsModel, logScrollModel);
  const propertiesTabModel = usePropertiesTab(panelLayoutModel);
  const notesTabModel = useNotesTab(panelLayoutModel, panelActionsModel);
  return {
    panelLayoutModel,
    panelActionsModel,
    notesTabModel,
    messagesTabModel,
    commLogTabModel,
    propertiesTabModel,
  };
}
