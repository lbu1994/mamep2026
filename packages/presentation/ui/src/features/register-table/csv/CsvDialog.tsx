import { runCsvTask } from "./run-csv-task";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { App } from "antd";
import Modal from "antd/es/modal";
import Radio from "antd/es/radio";
import Space from "antd/es/space";
import {
  CSV_BYTE_LIMIT,
  registerCsvSteps,
  RegisterCsvError,
  registerCsvFileName,
  type ParsedRegisterCsv,
  type RegisterCsvMode,
} from "@mamep2026/register-table/register-csv";
import {
  openTextFileResponseSchema,
  saveTextFileResponseSchema,
} from "@mamep2026/platform-api";
import { useAppStore } from "../../../state/app-store";
import type { CsvTarget } from "../../../state/slices/register-csv";
import type { useTableContributions } from "../hooks/useTableContributions";
import { ImportPreview } from "./ImportPreview";

interface Props {
  action: File | "import" | "export";
  table: Pick<
    ReturnType<typeof useTableContributions>,
    "sheetId" | "host" | "pluginTable" | "tableTypeTitle"
  >;
  setAction: (value: null) => void;
}
interface Source {
  file: ParsedRegisterCsv;
  name: string;
}

async function loadFile(
  action: File | "import",
  host: NonNullable<Props["table"]["host"]>,
  signal: AbortSignal,
) {
  let name: string;
  let text: string;
  if (action === "import") {
    const result = await host.openTextFile({
      format: "csv",
      suggestedName: "registers.csv",
    });
    if (!result.ok) throw new Error(result.error.code);
    const opened = openTextFileResponseSchema.parse(result.value);
    if (opened.content === null) return null;
    name = opened.fileName ?? "";
    if (name && !name.toLowerCase().endsWith(".csv"))
      throw new RegisterCsvError("format");
    text = opened.content;
  } else {
    if (!action.name.toLowerCase().endsWith(".csv"))
      throw new RegisterCsvError("format");
    if (action.size > CSV_BYTE_LIMIT) throw new RegisterCsvError("size");
    name = action.name;
    const buffer = await action.arrayBuffer();
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      throw new RegisterCsvError("encoding");
    }
  }
  signal.throwIfAborted();
  return {
    file: await runCsvTask(registerCsvSteps.parseRecords(text), signal),
    name,
  };
}

export default function CsvDialog({ action, table, setAction }: Props) {
  const { host, sheetId, pluginTable, tableTypeTitle } = table;
  const { message } = App.useApp();
  const { t } = useTranslation();
  const [source, setSource] = useState<Source | null>(null);
  const [target] = useState<CsvTarget | null>(() => {
    const state = useAppStore.getState();
    const sheet = state.workspace.sheets.find(
      (item) => item.sheetId === sheetId,
    );
    return sheet
      ? {
          sheet,
          workspaceId: state.workspace.workspaceId,
          resolver: state.dataTypeResolver,
          anchor: state.selectedRowIds.at(-1) ?? null,
        }
      : null;
  });
  const active = useAppStore(
    (state) =>
      (state.activeSheetId ?? state.workspace.activeSheetId) === sheetId &&
      state.workspace.workspaceId === target?.workspaceId &&
      state.host === host &&
      state.dataTypeResolver === target?.resolver &&
      !state.unavailablePluginSheetIds.has(sheetId),
  );
  const unsupported =
    !host ||
    (action === "export"
      ? host.capabilities.workspaceExport
      : host.capabilities.workspaceImport) === "unsupported";
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Defer opening the native picker until after the initial effect cleanup.
    void Promise.resolve()
      .then(async () => {
        if (signal.aborted) return;
        if (!active || !host || unsupported) {
          void message.warning(
            t(unsupported ? "csv.unsupported" : "csv.stale"),
          );
          setAction(null);
          return;
        }
        if (action === "export") return;
        const loaded = await loadFile(action, host, signal);
        if (!signal.aborted) {
          if (loaded) setSource(loaded);
          else setAction(null);
        }
      })
      .catch((cause: unknown) => {
        if (signal.aborted) return;
        void message.error(
          t(
            cause instanceof RegisterCsvError
              ? "csv.error." + cause.code
              : "csv.failed",
          ),
        );
        setAction(null);
      });
    return () => controller.abort();
  }, [active, host, action, unsupported, message, t, setAction]);

  if (!target || !host || unsupported || !active) return null;
  const close = () => setAction(null);
  if (action !== "export")
    return source ? (
      <ImportPreview
        target={target}
        file={source.file}
        fileName={source.name}
        title={tableTypeTitle}
        hidden={pluginTable?.hiddenColumns}
        close={close}
      />
    ) : (
      <Modal
        open
        title={t("table.importTable")}
        onCancel={close}
        okButtonProps={{ style: { display: "none" } }}
        cancelText={t("csv.cancel")}
      >
        {t("csv.processing")}
      </Modal>
    );
  return <ExportDialog target={target} table={table} setAction={setAction} />;
}

function ExportDialog({
  table,
  setAction,
  target,
}: Omit<Props, "action"> & { target: CsvTarget }) {
  const { host, sheetId, pluginTable } = table;
  const { message } = App.useApp();
  const { t } = useTranslation();
  const [mode, setMode] = useState<RegisterCsvMode>("simple");
  const [saving, setSaving] = useState(false);
  const exportTask = useRef<AbortController | null>(null);
  useEffect(() => () => exportTask.current?.abort(), []);
  const close = () => {
    exportTask.current?.abort();
    setAction(null);
  };
  async function save() {
    if (!host || saving) return;
    const controller = new AbortController();
    exportTask.current = controller;
    setSaving(true);
    try {
      const current = useAppStore
        .getState()
        .workspace.sheets.find((sheet) => sheet.sheetId === sheetId);
      if (!current) throw new Error("Missing CSV source");
      const content = await runCsvTask(
        registerCsvSteps.serializeRows(
          current,
          mode,
          pluginTable?.hiddenColumns,
        ),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const result = await host.saveTextFile({
        suggestedName: registerCsvFileName(current.name),
        content,
        mimeType: "text/csv",
      });
      if (controller.signal.aborted) return;
      if (!result.ok) throw new Error(result.error.code);
      if (saveTextFileResponseSchema.parse(result.value).saved)
        void message.success(t("csv.exported"));
      setAction(null);
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      void message.error(
        t(
          cause instanceof RegisterCsvError
            ? "csv.error." + cause.code
            : "csv.failed",
        ),
      );
      setSaving(false);
    }
  }
  return (
    <Modal
      open
      title={t("table.exportTable")}
      okText={t("csv.export")}
      cancelText={t("csv.cancel")}
      onCancel={close}
      onOk={save}
      confirmLoading={saving}
    >
      <p>
        {target.sheet.name} ·{" "}
        {t("csv.rows", { count: target.sheet.rows.length })}
      </p>
      <Radio.Group
        disabled={saving}
        value={mode}
        onChange={(event) =>
          setMode(event.target.value === "full" ? "full" : "simple")
        }
      >
        <Space orientation="vertical">
          <Radio value="simple">{t("csv.simpleHint")}</Radio>
          <Radio value="full">{t("csv.fullHint")}</Radio>
        </Space>
      </Radio.Group>
    </Modal>
  );
}
