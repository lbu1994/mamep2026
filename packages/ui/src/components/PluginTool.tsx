import { DevicePluginTool } from "./DevicePluginTool";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Alert from "antd/es/alert";
import Button from "antd/es/button";
import Form from "antd/es/form";
import Input from "antd/es/input";
import Select from "antd/es/select";
import Switch from "antd/es/switch";
import Progress from "antd/es/progress";
import CopyOutlined from "@ant-design/icons/es/icons/CopyOutlined";
import CheckOutlined from "@ant-design/icons/es/icons/CheckOutlined";
import UploadOutlined from "@ant-design/icons/es/icons/UploadOutlined";
import CalculatorOutlined from "@ant-design/icons/es/icons/CalculatorOutlined";
import "./plugin-tool.css";
import {
  TOOL_LIMITS,
  encodeToolBytes,
  type ToolDefinition,
  type ToolValues,
  type ToolRequest,
} from "@mamep2026/plugin-api";
import type { BinaryFileSource } from "@mamep2026/platform-api";
import type { AppHost } from "../host";
import { readToolState, saveToolState } from "../plugin/tool-state";

/** Host-rendered controls inherit ConfigProvider tokens; no plugin HTML is evaluated. */
function CalculatorPluginTool({
  host,
  pluginId,
  tool,
}: {
  host: AppHost;
  pluginId: string;
  tool: ToolDefinition;
}): React.ReactNode {
  const { t, i18n } = useTranslation();
  const label = (value: ToolDefinition["title"]) =>
    i18n.language.startsWith("zh")
      ? (value["zh-CN"] ?? value["en-US"])
      : value["en-US"];
  const [initial] = useState(() => readToolState(pluginId, tool));
  const [values, setValues] = useState(initial.values);
  const [text, setText] = useState(initial.text);
  const [copied, setCopied] = useState<{ id: string; value: string } | null>(
    null,
  );
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  const [details, setDetails] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [configuring, setConfiguring] = useState(true);
  const [progress, setProgress] = useState(0);
  const [file, setFile] = useState<BinaryFileSource | null>(null);
  const fileRef = useRef<BinaryFileSource | null>(null);
  const fileAbort = useRef(new AbortController());
  const mounted = useRef(false);
  const sequence = useRef(0);
  const job = useRef<string | null>(null);
  const current = useRef({ values, text });
  const isFile = values[tool.input.formatField] === tool.input.fileValue;
  const invoke = async (request: Omit<ToolRequest, "version" | "toolId">) => {
    const reply = await host.pluginRegistry.invokeTool(pluginId, {
      ...request,
      version: 1,
      toolId: tool.id,
    });
    if (reply.error !== undefined) throw new Error(reply.error);
    return reply;
  };
  const persist = (nextValues: ToolValues, nextText: string) => {
    current.current = { values: nextValues, text: nextText };
    saveToolState(pluginId, tool, nextValues, nextText);
  };
  const cancel = () => {
    const id = job.current;
    job.current = null;
    if (id !== null)
      void invoke({ event: "cancel", sessionId: id }).catch(() => {});
    setBusy(false);
  };
  const configure = async (next: ToolValues, changedField?: string) => {
    const revision = ++sequence.current;
    setConfiguring(true);
    try {
      const reply = await invoke({
        event: "change",
        sessionId: "configuration",
        values: next,
        ...(changedField === undefined ? {} : { changedField }),
      });
      if (!mounted.current || sequence.current !== revision) return;
      const patched = { ...next, ...reply.values };
      setValues(patched);
      setDetails(reply.details ?? "");
      setError("");
      persist(patched, current.current.text);
    } catch (cause) {
      if (mounted.current && sequence.current === revision) {
        setDetails("");
        setError(String(cause instanceof Error ? cause.message : cause));
      }
    } finally {
      if (mounted.current && sequence.current === revision)
        setConfiguring(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    fileAbort.current = new AbortController();
    void configure(current.current.values);
    return () => {
      mounted.current = false;
      const id = job.current;
      job.current = null;
      if (id !== null)
        void host.pluginRegistry
          .invokeTool(pluginId, {
            version: 1,
            toolId: tool.id,
            event: "cancel",
            sessionId: id,
          })
          .catch(() => {});
      fileAbort.current.abort();
      fileRef.current?.close();
    };
    // This component is keyed by the contribution identity; fields never capture a different tool.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, pluginId, tool.id]);
  const chooseFile = async (dropped?: File) => {
    if (
      !host.pluginRegistry.canUseToolFiles(pluginId) ||
      host.openBinaryFile === undefined
    ) {
      setError(t("tools.fileUnavailable"));
      return;
    }
    try {
      const selected = await host.openBinaryFile(
        fileAbort.current.signal,
        dropped,
      );
      if (!mounted.current || !host.pluginRegistry.canUseToolFiles(pluginId)) {
        selected?.close();
        return;
      }
      if (selected !== null) {
        fileRef.current?.close();
        fileRef.current = selected;
        setFile(selected);
        setOutputs({});
        setError("");
      }
    } catch (cause) {
      if (mounted.current)
        setError(String(cause instanceof Error ? cause.message : cause));
    }
  };
  const calculate = async () => {
    if (job.current !== null || configuring) return;
    if (isFile && file === null) {
      setError(t("tools.selectFile"));
      return;
    }
    const bytes = isFile ? null : new TextEncoder().encode(text);
    if (bytes !== null && bytes.length > TOOL_LIMITS.textBytes) {
      setError(t("tools.textTooLarge"));
      return;
    }
    const id = `${Date.now()}-${++sequence.current}`;
    job.current = id;
    setBusy(true);
    setError("");
    setOutputs({});
    setProgress(0);
    try {
      const source = isFile ? "file" : "text";
      await invoke({ event: "start", sessionId: id, values, source });
      const size = bytes?.length ?? file?.size ?? 0;
      for (let offset = 0; offset < size; offset += TOOL_LIMITS.chunkBytes) {
        if (job.current !== id) return;
        const length = Math.min(TOOL_LIMITS.chunkBytes, size - offset);
        const chunk =
          bytes?.subarray(offset, offset + length) ??
          (await file?.read(offset, length));
        if (job.current !== id || chunk === undefined) return;
        await invoke({
          event: "chunk",
          sessionId: id,
          source,
          data: encodeToolBytes(chunk),
        });
        if (job.current !== id) return;
        setProgress(Math.round(((offset + length) / size) * 100));
        // Keep chunk acknowledgements below the existing runtime message-rate budget.
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      if (job.current !== id) return;
      const reply = await invoke({ event: "finish", sessionId: id });
      if (job.current === id) {
        setOutputs(reply.outputs ?? {});
        setProgress(100);
      }
    } catch (cause) {
      if (job.current === id) {
        setError(String(cause instanceof Error ? cause.message : cause));
        // Release the accumulator after a host read failure; revoked runtimes may reject cleanup.
        void invoke({ event: "cancel", sessionId: id }).catch(() => {});
      }
    } finally {
      if (job.current === id) {
        job.current = null;
        setBusy(false);
      }
    }
  };
  // Input-related controls follow the existing declaration; no plugin IDs enter the renderer.
  const inputFields = tool.fields.filter(
    (field) =>
      field.id === tool.input.formatField ||
      field.enabledWhen?.field === tool.input.formatField,
  );
  const parameterFields = tool.fields.filter(
    (field) => !inputFields.includes(field),
  );
  const hasResults = Object.keys(outputs).length > 0;
  const dataId = `${pluginId}-${tool.id}-data`;
  const isLocked = (field: ToolDefinition["fields"][number]) =>
    field.enabledWhen !== undefined &&
    values[field.enabledWhen.field] !== field.enabledWhen.equals;
  const renderField = (field: ToolDefinition["fields"][number]) => {
    const disabled = busy || isLocked(field);
    const change = (value: string | boolean) => {
      cancel();
      const next = { ...values, [field.id]: value };
      setValues(next);
      setOutputs({});
      persist(next, text);
      void configure(next, field.id);
    };
    const wide =
      field.type === "select" &&
      field.enabledWhen === undefined &&
      field.id !== tool.input.formatField;
    return (
      <Form.Item
        key={field.id}
        className={`plugin-tool__field${wide ? " plugin-tool__field--wide" : ""}${field.type === "boolean" ? " plugin-tool__field--switch" : ""}`}
        label={label(field.title)}
        htmlFor={`${pluginId}-${field.id}`}
      >
        {field.type === "select" ? (
          <Select
            id={`${pluginId}-${field.id}`}
            aria-label={label(field.title)}
            disabled={disabled}
            showSearch={(field.options?.length ?? 0) > 10}
            optionFilterProp="label"
            value={String(values[field.id] ?? "")}
            options={(field.options ?? []).map((item) => ({
              value: item.value,
              label: label(item.title),
            }))}
            onChange={(value: string) => change(value)}
          />
        ) : field.type === "boolean" ? (
          <Switch
            id={`${pluginId}-${field.id}`}
            aria-label={label(field.title)}
            disabled={disabled}
            checked={values[field.id] === true}
            onChange={change}
          />
        ) : (
          <Input
            id={`${pluginId}-${field.id}`}
            aria-label={label(field.title)}
            disabled={disabled}
            value={String(values[field.id] ?? "")}
            maxLength={4096}
            onChange={(event) => change(event.target.value)}
            className="plugin-tool__code"
          />
        )}
      </Form.Item>
    );
  };
  return (
    <section className="plugin-tool" aria-label={label(tool.title)}>
      <div className="plugin-tool__page">
        <header className="plugin-tool__header">
          <CalculatorOutlined aria-hidden />
          <h2>{label(tool.title)}</h2>
        </header>
        <Form
          layout="vertical"
          size="middle"
          className={`plugin-tool__layout${parameterFields.length === 0 ? " plugin-tool__layout--simple" : ""}`}
        >
          <section
            className="plugin-tool__panel plugin-tool__input"
            aria-label={t("tools.inputSection")}
          >
            <div className="plugin-tool__section-heading">
              <h3>
                <label htmlFor={dataId}>{label(tool.input.title)}</label>
              </h3>
              <span>
                {isFile ? t("tools.fileLimit") : t("tools.textLimit")}
              </span>
            </div>
            <div className="plugin-tool__fields">
              {inputFields.map(renderField)}
            </div>
            {parameterFields.length === 0 && details && (
              <div className="plugin-tool__details plugin-tool__code">
                {details}
              </div>
            )}
            <div className="plugin-tool__data">
              {isFile ? (
                <div
                  className="plugin-tool__dropzone"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (!busy && event.dataTransfer.files[0])
                      void chooseFile(event.dataTransfer.files[0]);
                  }}
                >
                  <UploadOutlined
                    className="plugin-tool__upload-icon"
                    aria-hidden
                  />
                  <strong className="plugin-tool__filename">
                    {file?.name ?? t("tools.dropFile")}
                  </strong>
                  {file && (
                    <span>
                      {t("tools.fileSize", {
                        size: file.size.toLocaleString(i18n.language),
                      })}
                    </span>
                  )}
                  <Button
                    id={dataId}
                    aria-label={t("tools.chooseFile")}
                    disabled={
                      busy ||
                      host.openBinaryFile === undefined ||
                      !host.pluginRegistry.canUseToolFiles(pluginId)
                    }
                    onClick={() => void chooseFile()}
                  >
                    {t("tools.chooseFile")}
                  </Button>
                </div>
              ) : (
                <Input.TextArea
                  id={dataId}
                  aria-label={label(tool.input.title)}
                  value={text}
                  disabled={busy}
                  rows={4}
                  spellCheck={false}
                  className="plugin-tool__editor plugin-tool__code"
                  onChange={(event) => {
                    const next = event.target.value;
                    if (
                      new TextEncoder().encode(next).length >
                      TOOL_LIMITS.textBytes
                    ) {
                      setError(t("tools.textTooLarge"));
                      return;
                    }
                    setText(next);
                    setOutputs({});
                    setError("");
                    persist(values, next);
                  }}
                />
              )}
            </div>
            <div className="plugin-tool__actions">
              <Button
                type="primary"
                loading={busy}
                disabled={configuring}
                onClick={() => void calculate()}
              >
                {t("tools.calculate")}
              </Button>
              {busy && <Button onClick={cancel}>{t("tools.cancel")}</Button>}
              <Button
                type="text"
                disabled={busy}
                onClick={() => {
                  setText("");
                  setOutputs({});
                  setError("");
                  fileRef.current?.close();
                  fileRef.current = null;
                  setFile(null);
                  persist(values, "");
                }}
              >
                {t("tools.clear")}
              </Button>
            </div>
            {busy && <Progress percent={progress} size="small" />}
            {error && (
              <Alert
                type="error"
                showIcon
                title={error}
                className="plugin-tool__error"
              />
            )}
          </section>
          {parameterFields.length > 0 && (
            <section
              className="plugin-tool__panel plugin-tool__parameters"
              aria-label={t("tools.parameters")}
            >
              <div className="plugin-tool__section-heading">
                <h3>{t("tools.parameters")}</h3>
              </div>
              <div className="plugin-tool__fields">
                {parameterFields.map((field) => {
                  if (!isLocked(field)) return renderField(field);
                  const value = values[field.id];
                  const option = field.options?.find(
                    (item) => item.value === value,
                  );
                  return (
                    <dl key={field.id} className="plugin-tool__reading">
                      <dt>{label(field.title)}</dt>
                      <dd>
                        {option
                          ? label(option.title)
                          : typeof value === "boolean"
                            ? t(value ? "tools.on" : "tools.off")
                            : value}
                      </dd>
                    </dl>
                  );
                })}
              </div>
              {details && (
                <div className="plugin-tool__details plugin-tool__code">
                  {details}
                </div>
              )}
            </section>
          )}
          <section
            className="plugin-tool__panel plugin-tool__results"
            aria-label={t("tools.results")}
          >
            <div className="plugin-tool__section-heading">
              <h3>{t("tools.results")}</h3>
              <span role="status">
                {hasResults && <CheckOutlined aria-hidden />}
                {busy
                  ? t("tools.calculating")
                  : hasResults
                    ? t("tools.resultReady")
                    : t("tools.awaitingInput")}
              </span>
            </div>
            <div className="plugin-tool__outputs">
              {tool.outputs.map((output, index) => {
                const value = outputs[output.id];
                const wasCopied =
                  value !== undefined &&
                  copied?.id === output.id &&
                  copied.value === value;
                return (
                  <div
                    key={output.id}
                    className={`plugin-tool__output${index === 0 ? " plugin-tool__output--primary" : ""}`}
                  >
                    <label htmlFor={`${pluginId}-output-${output.id}`}>
                      {label(output.title)}
                    </label>
                    <Input.TextArea
                      id={`${pluginId}-output-${output.id}`}
                      readOnly
                      autoSize
                      rows={1}
                      value={value ?? ""}
                      placeholder="—"
                      variant="borderless"
                      className="plugin-tool__result-value plugin-tool__code"
                    />
                    <Button
                      size="small"
                      type="text"
                      icon={wasCopied ? <CheckOutlined /> : <CopyOutlined />}
                      aria-label={`${t(wasCopied ? "tools.copied" : "tools.copy")} ${label(output.title)}`}
                      disabled={value === undefined}
                      onClick={() => {
                        if (value !== undefined)
                          void host
                            .copyTextToClipboard(value)
                            .then((result) => {
                              if (!mounted.current) return;
                              if (result.ok)
                                setCopied({ id: output.id, value });
                              else setError(t("tools.copyFailed"));
                            })
                            .catch(() => {
                              if (mounted.current)
                                setError(t("tools.copyFailed"));
                            });
                      }}
                    >
                      {t(wasCopied ? "tools.copied" : "tools.copy")}
                    </Button>
                  </div>
                );
              })}
            </div>
          </section>
        </Form>
      </div>
    </section>
  );
}

/** Keep existing calculation tools unchanged while dispatching device workspaces. */
export function PluginTool(props: {
  host: AppHost;
  pluginId: string;
  tool: ToolDefinition;
}): React.ReactNode {
  return props.tool.mode === "device" ? (
    <DevicePluginTool {...props} />
  ) : (
    <CalculatorPluginTool {...props} />
  );
}
