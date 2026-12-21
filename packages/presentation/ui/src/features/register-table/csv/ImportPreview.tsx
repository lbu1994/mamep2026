import { runCsvTask } from "./run-csv-task";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { App } from "antd";
import Alert from "antd/es/alert";
import Modal from "antd/es/modal";
import Radio from "antd/es/radio";
import Input from "antd/es/input";
import Space from "antd/es/space";
import {
  registerCsvSteps,
  RegisterCsvError,
  type ParsedRegisterCsv,
  type RegisterCsvImportPreview,
} from "@mamep2026/register-table/register-csv";
import type {
  CsvTarget,
  CsvOperation,
} from "../../../state/slices/register-csv";
import { useAppStore } from "../../../state/app-store";

interface Props {
  target: CsvTarget;
  file: ParsedRegisterCsv;
  fileName: string;
  title: string;
  hidden: readonly string[] | undefined;
  close: () => void;
}

function Summary({ preview }: { preview: RegisterCsvImportPreview }) {
  const { t } = useTranslation();
  const { issues, rows, matched } = preview;
  const count = (code: string) =>
    issues.filter((issue) => issue.code === code).length;
  return (
    <section>
      <h4>{t("csv.analysis")}</h4>
      <p>
        {t("csv.rows", { count: rows.length })} ·{" "}
        {t("csv.columns", { matched, ignored: count("ignored") })}
      </p>
      <p>
        {t("csv.invalid", {
          addresses: count("address"),
          data: count("data"),
          defaults: count("default"),
        })}
      </p>
      {issues.length > 0 && (
        <details>
          <summary>{t("csv.details", { count: issues.length })}</summary>
          <ol
            style={{
              maxHeight: 180,
              overflow: "auto",
              overflowWrap: "anywhere",
            }}
          >
            {issues.slice(0, 100).map((issue, index) => (
              <li key={index}>
                {t("csv.record", { record: issue.record })} · {issue.field} ·{" "}
                {t("csv.issue." + issue.code)}
              </li>
            ))}
          </ol>
          {issues.length > 100 && t("csv.truncated")}
        </details>
      )}
    </section>
  );
}

/** Discard an unfinished preview when the destination or column mapping changes. */
function useCsvPreview(
  file: ParsedRegisterCsv,
  current: CsvTarget,
  hidden: Props["hidden"],
  newTable: boolean,
) {
  const request = useMemo(
    () => ({ file, current, hidden, newTable }),
    [file, current, hidden, newTable],
  );
  const [result, setResult] = useState<{
    request: typeof request;
    value: RegisterCsvImportPreview | RegisterCsvError;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    const sheet = request.current.sheet;
    const radix = request.file.metadata.get("addressradix");
    const destination: typeof sheet =
      request.newTable &&
      !sheet.addressLayout?.scalarTypes &&
      (radix === "dec" || radix === "hex")
        ? { ...sheet, registerRadix: radix }
        : sheet;
    const task = registerCsvSteps.prepareRows(
      request.file,
      destination,
      request.current.resolver,
      request.hidden,
    );
    void runCsvTask(task, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setResult({ request, value });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            request,
            value:
              cause instanceof RegisterCsvError
                ? cause
                : new RegisterCsvError("format"),
          });
      });
    return () => controller.abort();
  }, [request]);
  return result?.request === request ? result.value : undefined;
}

export function ImportPreview({
  target,
  file,
  fileName,
  title,
  hidden,
  close,
}: Props) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [operation, setOperation] = useState<CsvOperation>("new");
  const [name, setName] = useState(
    file.metadata.get("tablename")?.trim() || fileName.replace(/\.csv$/i, ""),
  );
  const [current, setCurrent] = useState(target);
  const selected = useAppStore((s) => s.selectedRowIds.at(-1) ?? null);
  const newTable = operation === "new";
  const preview = useCsvPreview(file, current, hidden, newTable);
  const blocked = preview instanceof RegisterCsvError;
  const replace = operation === "replace";
  function confirm() {
    if (!preview || preview instanceof RegisterCsvError) return;
    const latest = useAppStore.getState();
    const status = latest.applyRegisterCsvImport(
      current,
      preview,
      operation,
      name,
    );
    if (status === "ok") {
      void message.success(t("csv.imported"));
      close();
      return;
    }
    if (status === "limit") {
      void message.error(t("csv.error.limit"));
      return;
    }
    const sheet = latest.workspace.sheets.find(
      (item) => item.sheetId === current.sheet.sheetId,
    );
    void message.warning(t("csv.stale"));
    if (
      !sheet ||
      latest.workspace.workspaceId !== current.workspaceId ||
      latest.dataTypeResolver !== current.resolver
    ) {
      close();
      return;
    }
    setCurrent({
      ...current,
      sheet,
      anchor: latest.selectedRowIds.at(-1) ?? null,
    });
  }
  const options: CsvOperation[] = ["new", "append", "insert", "replace"];
  return (
    <Modal
      open
      title={t("table.importTable")}
      onCancel={close}
      onOk={confirm}
      okText={t("csv.import")}
      cancelText={t("csv.cancel")}
      okButtonProps={{
        disabled: !preview || blocked || (operation === "insert" && !selected),
        danger: replace,
      }}
    >
      <p style={{ overflowWrap: "anywhere" }}>
        {fileName} · {t("csv." + file.mode)} · {title}
      </p>
      <Radio.Group value={operation}>
        <Space orientation="vertical">
          {options.map((value) => (
            <Radio
              key={value}
              value={value}
              disabled={value === "insert" && !selected}
              onChange={() => setOperation(value)}
            >
              {t("csv." + value)}
            </Radio>
          ))}
        </Space>
      </Radio.Group>
      {newTable && (
        <p>
          <label>
            {t("csv.name")}
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        </p>
      )}
      {replace && (
        <Alert
          type="warning"
          showIcon
          title={t("csv.overwrite", { name: current.sheet.name })}
        />
      )}
      {!preview ? (
        <p>{t("csv.processing")}</p>
      ) : blocked ? (
        <Alert type="error" title={t("csv.error." + preview.code)} />
      ) : (
        <Summary preview={preview} />
      )}
    </Modal>
  );
}
