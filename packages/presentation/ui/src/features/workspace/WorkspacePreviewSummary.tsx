import Descriptions from "antd/es/descriptions";
import { useTranslation } from "react-i18next";
import type { WorkspaceImportPreview } from "../../state/app-store";

export function WorkspacePreviewSummary({
  preview,
  backupTime,
}: {
  preview: WorkspaceImportPreview;
  backupTime?: string;
}) {
  const { t } = useTranslation();
  return (
    <Descriptions className="workspace-preview-summary" column={1} size="small">
      <Descriptions.Item label={t("workspace.previewName")}>
        <strong>{preview.name}</strong>
      </Descriptions.Item>
      {backupTime && (
        <Descriptions.Item label={t("recovery.backupTime")}>
          {backupTime}
        </Descriptions.Item>
      )}
      <Descriptions.Item label={t("workspace.previewSheets")}>
        {preview.sheets}
      </Descriptions.Item>
      <Descriptions.Item label={t("workspace.previewRows")}>
        {preview.rows}
      </Descriptions.Item>
      <Descriptions.Item label={t("workspace.previewConnections")}>
        {preview.connections}
      </Descriptions.Item>
      <Descriptions.Item label={t("workspace.previewSchemaVersion")}>
        {preview.schemaVersion}
      </Descriptions.Item>
    </Descriptions>
  );
}
