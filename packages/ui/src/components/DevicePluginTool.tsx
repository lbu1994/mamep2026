import { useEffect, useId, useRef, useState } from "react";
import { CheckOutlined, DownloadOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import {
  Alert,
  App,
  Button,
  Empty,
  Form,
  Input,
  Pagination,
  Progress,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
} from "antd";
import {
  decodeToolBytes,
  encodeToolBytes,
  type ToolDefinition,
  type ToolReply,
  type ToolRequest,
} from "@mamep2026/plugin-api";
import type { AppHost } from "../host";
import { readToolState, saveToolState } from "../plugin/tool-state";
import "./device-plugin-tool.css";

type View = NonNullable<ToolRequest["view"]>;
const PAGE_SIZE = 50;
const newJobId = () => crypto.randomUUID();
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Host-rendered device workspace. Plugin replies contain data, never DOM or scripts. */
export function DevicePluginTool({
  host,
  pluginId,
  tool,
}: {
  host: AppHost;
  pluginId: string;
  tool: Extract<ToolDefinition, { mode: "device" }>;
}): React.ReactNode {
  const { i18n } = useTranslation();
  const { modal } = App.useApp();
  const formId = useId();
  const words = (en: string, zh: string) =>
    i18n.language.startsWith("zh") ? zh : en;
  const label = (title: ToolDefinition["title"]) =>
    i18n.language.startsWith("zh")
      ? (title["zh-CN"] ?? title["en-US"])
      : title["en-US"];
  const [values, setValues] = useState(
    () => readToolState(pluginId, tool).values,
  );
  const valuesRef = useRef(values);
  const [connection, setConnection] = useState(() => host.getCommProperties());
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ToolReply["result"]>();
  const [details, setDetails] = useState("");
  const [view, setView] = useState<View>("table");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState("");
  const mounted = useRef(false);
  const querySequence = useRef(0);
  const active = useRef<{ id: string; cancelled: boolean } | null>(null);
  const dismissConfirmation = useRef<(() => void) | null>(null);
  const resultSession = useRef("view");
  const definition = tool.device;
  const supportsFiles =
    definition?.fileResources === undefined ||
    definition.fileResources.includes(String(values[definition.resourceField]));
  const resource = tool.fields.find(
    (field) => field.id === definition?.resourceField,
  );
  const selectedResource = resource?.options?.find(
    (option) => option.value === values[resource.id],
  );
  const parameterFields = tool.fields.filter(
    (field) => field.id !== definition?.resourceField,
  );
  const resourceFields = parameterFields.filter(
    (field) =>
      field.enabledWhen?.field === resource?.id &&
      resource?.options?.some(
        (option) => option.value === field.enabledWhen?.equals,
      ),
  );
  const selectedFields = resourceFields.filter(
    (field) =>
      resource !== undefined &&
      field.enabledWhen?.equals === values[resource.id],
  );
  const invoke = async (request: Omit<ToolRequest, "version" | "toolId">) => {
    const reply = await host.pluginRegistry.invokeTool(pluginId, {
      version: 0,
      toolId: tool.id,
      ...request,
    });
    if (reply.error !== undefined)
      throw new Error(
        typeof reply.error === "string" ? reply.error : label(reply.error),
      );
    return reply;
  };
  const query = async (
    nextView: View,
    nextPage = 1,
    nextSearch = search,
    nextSelection = selection,
  ) => {
    const sequence = ++querySequence.current;
    try {
      const reply = await invoke({
        event: "query",
        sessionId: resultSession.current,
        values: valuesRef.current,
        view: nextView,
        offset: (nextPage - 1) * PAGE_SIZE,
        query: nextSearch,
        selection: nextSelection,
      });
      if (!mounted.current || sequence !== querySequence.current) return;
      setResult(reply.result);
      setDetails(reply.details ?? "");
    } catch (cause) {
      if (mounted.current && sequence === querySequence.current)
        setError(errorText(cause));
    }
  };
  useEffect(() => {
    mounted.current = true;
    const sequence = querySequence;
    const confirmation = dismissConfirmation;
    void host.pluginRegistry
      .invokeTool(pluginId, {
        version: 0,
        toolId: tool.id,
        event: "change",
        sessionId: "configuration",
        values: valuesRef.current,
      })
      .catch((cause: unknown) => {
        if (mounted.current) setError(errorText(cause));
      });
    const unsubscribe = host.subscribeConnectionState((state) => {
      // The event can precede the host's session snapshot replacement.
      setConnection({ ...host.getCommProperties(), connectionState: state });
      if (state !== "connected" && active.current !== null)
        active.current.cancelled = true;
    });
    return () => {
      mounted.current = false;
      sequence.current++;
      confirmation.current?.();
      confirmation.current = null;
      unsubscribe();
      if (active.current !== null) active.current.cancelled = true;
      else
        void host.pluginRegistry
          .invokeTool(pluginId, {
            version: 0,
            toolId: tool.id,
            event: "release",
            sessionId: resultSession.current,
          })
          .catch(() => {});
    };
  }, [host, pluginId, tool.id]);

  const update = (id: string, value: string | boolean) => {
    const next = { ...valuesRef.current, [id]: value };
    if (id === definition?.resourceField) {
      if (valuesRef.current[id] === value) return;
      for (const field of tool.fields)
        if (field.persist === false) next[field.id] = field.initial;
      setResult(undefined);
      setDetails("");
      setSelection("");
      setPage(1);
      setView("table");
      setSearch("");
      querySequence.current++;
    }
    valuesRef.current = next;
    setValues(next);
    setError("");
    saveToolState(pluginId, tool, next, "");
    void invoke({
      event: "change",
      sessionId: "configuration",
      values: next,
      changedField: id,
    })
      .then(() => {
        if (mounted.current && valuesRef.current === next) {
          if (id === definition?.resourceField) void query("table", 1, "", "");
          else if (result !== undefined) void query(view, 1, search, "");
        }
      })
      .catch((cause: unknown) => {
        if (mounted.current) setError(errorText(cause));
      });
  };

  const run = async (trigger: HTMLElement) => {
    if (
      active.current !== null ||
      definition === undefined ||
      host.deviceTransfer === undefined
    )
      return;
    const job = {
      id: newJobId(),
      cancelled: false,
    };
    active.current = job;
    setBusy(true);
    setError("");
    setProgress(0);
    let transferToken: string | undefined;
    let completed = false;
    const transfer = async (request: NonNullable<ToolReply["exchange"]>) => {
      if (transferToken === undefined || host.deviceTransfer === undefined)
        throw new Error("Device transfer is unavailable.");
      const response = await host.deviceTransfer({
        version: 0,
        action: "exchange",
        pluginId,
        token: transferToken,
        request,
      });
      if (!response.ok)
        throw new Error(response.error.technicalMessage ?? response.error.code);
      return response.value.pdu ?? [];
    };
    try {
      const configured = await invoke({
        event: "change",
        sessionId: job.id,
        values: valuesRef.current,
      });
      if (configured.confirmation !== undefined) {
        const confirmation = configured.confirmation;
        const accepted = await new Promise<boolean>((resolve) => {
          const dialog = modal.confirm({
            title: label(confirmation.title),
            content: label(confirmation.message),
            okButtonProps: { danger: true },
            focusable: { autoFocusButton: "cancel" },
            afterClose: () => {
              if (trigger.isConnected && !trigger.matches(":disabled")) {
                trigger.focus({ preventScroll: true });
              }
            },
            onOk: () => {
              dismissConfirmation.current = null;
              resolve(true);
            },
            onCancel: () => {
              dismissConfirmation.current = null;
              resolve(false);
            },
          });
          dismissConfirmation.current = () => {
            dialog.destroy();
            resolve(false);
          };
        });
        if (!accepted) return;
      }
      if (job.cancelled || !mounted.current) return;
      const opened = await host.deviceTransfer({
        version: 0,
        action: "open",
        pluginId,
        unitAddress: Number(valuesRef.current[definition.addressField]),
      });
      if (!opened.ok)
        throw new Error(opened.error.technicalMessage ?? opened.error.code);
      transferToken = opened.value.token;
      let reply = await invoke({
        event: "start",
        sessionId: job.id,
        values: valuesRef.current,
      });
      for (let step = 0; step < 8192; step++) {
        if (job.cancelled) break;
        if (reply.progress !== undefined && mounted.current)
          setProgress(reply.progress);
        if (reply.complete) {
          completed = true;
          break;
        }
        if (reply.exchange === undefined)
          throw new Error("Device tool did not provide the next step.");
        const response = await transfer(reply.exchange);
        reply = await invoke({ event: "receive", sessionId: job.id, response });
      }
      if (!completed && !job.cancelled)
        throw new Error("Device task exceeded the step limit.");
      if (completed) {
        resultSession.current = job.id;
        if (mounted.current) {
          setProgress(100);
          setView("table");
          setPage(1);
          setSearch("");
          setSelection("");
          await query("table", 1, "", "");
        }
      }
    } catch (cause) {
      if (mounted.current) {
        setError(errorText(cause));
        await query(view, page, search, selection);
      }
    } finally {
      if (!completed && transferToken !== undefined) {
        try {
          const cleanup = await invoke({ event: "cancel", sessionId: job.id });
          if (cleanup.exchange !== undefined) {
            const response = await transfer(cleanup.exchange);
            await invoke({
              event: "receive",
              sessionId: job.id,
              response,
            });
          }
        } catch (cause) {
          const message = `Device transfer state is unconfirmed: ${errorText(cause)}`;
          if (mounted.current) setError(message);
          else host.pushMessage("warning", "errors.internal", message);
        }
      }
      if (transferToken !== undefined) {
        try {
          await invoke({ event: "finish", sessionId: job.id });
        } catch (cause) {
          if (mounted.current) setError(errorText(cause));
        }
        try {
          await host.deviceTransfer?.({
            version: 0,
            action: "close",
            pluginId,
            token: transferToken,
          });
        } catch (cause) {
          if (mounted.current) setError(errorText(cause));
        }
      }
      active.current = null;
      if (mounted.current) setBusy(false);
      else void invoke({ event: "release", sessionId: job.id }).catch(() => {});
    }
  };

  const exportFile = async (id: string) => {
    if (saving || !host.pluginRegistry.canExportToolFiles(pluginId)) return;
    setSaving(true);
    setError("");
    try {
      let offset = 0;
      let artifact: ToolReply["artifact"];
      const chunks: Uint8Array[] = [];
      do {
        const reply = await invoke({
          event: "export",
          sessionId: resultSession.current,
          values: valuesRef.current,
          selection: id,
          offset,
        });
        if (reply.artifact === undefined)
          throw new Error("The requested file is unavailable.");
        const chunk = decodeToolBytes(reply.artifact.data);
        if (
          artifact !== undefined &&
          (artifact.size !== reply.artifact.size ||
            artifact.name !== reply.artifact.name)
        )
          throw new Error("File changed during export.");
        artifact = reply.artifact;
        if (
          offset + chunk.length > artifact.size ||
          (chunk.length === 0 && offset < artifact.size)
        )
          throw new Error("Invalid export chunk length.");
        chunks.push(chunk);
        offset += chunk.length;
        if (
          !mounted.current ||
          !host.pluginRegistry.canExportToolFiles(pluginId)
        )
          return;
      } while (offset < artifact.size);
      const bytes = new Uint8Array(offset);
      let target = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, target);
        target += chunk.length;
      }
      const saved = await host.saveTextFile({
        suggestedName: artifact.name,
        content: encodeToolBytes(bytes),
        encoding: "base64",
        mimeType: artifact.mimeType,
      });
      if (!saved.ok)
        throw new Error(saved.error.technicalMessage ?? saved.error.code);
    } catch (cause) {
      if (mounted.current) setError(errorText(cause));
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const renderField = (field: ToolDefinition["fields"][number]) => {
    const disabled =
      busy ||
      saving ||
      (field.enabledWhen !== undefined &&
        values[field.enabledWhen.field] !== field.enabledWhen.equals);
    const id = `${formId}-${field.id}`;
    return (
      <Form.Item key={field.id} label={label(field.title)} htmlFor={id}>
        {field.type === "boolean" ? (
          <Switch
            id={id}
            checked={values[field.id] === true}
            disabled={disabled}
            onChange={(value) => update(field.id, value)}
          />
        ) : field.type === "select" ? (
          <Select
            id={id}
            value={String(values[field.id])}
            disabled={disabled}
            options={(field.options ?? []).map((option) => ({
              value: option.value,
              label: label(option.title),
            }))}
            onChange={(value) => update(field.id, value)}
          />
        ) : (
          <Input
            id={id}
            className={
              field.id === definition?.addressField
                ? "device-tool__address"
                : undefined
            }
            value={String(values[field.id])}
            disabled={disabled}
            onChange={(event) => update(field.id, event.target.value)}
          />
        )}
      </Form.Item>
    );
  };

  return (
    <div className="device-tool">
      <header className="device-tool__header">
        <h2>{label(tool.title)}</h2>
        <Form layout="inline" className="device-tool__controls">
          {parameterFields
            .filter((field) => !resourceFields.includes(field))
            .map(renderField)}
          <Space wrap>
            <Button
              type="primary"
              disabled={
                busy ||
                saving ||
                connection.connectionState !== "connected" ||
                host.deviceTransfer === undefined
              }
              onClick={(event) => void run(event.currentTarget)}
            >
              {words("Read Selected", "读取当前项")}
            </Button>
            {busy && (
              <Button
                onClick={() => {
                  if (active.current !== null) active.current.cancelled = true;
                }}
              >
                {words("Cancel", "取消")}
              </Button>
            )}
          </Space>
        </Form>
      </header>
      {busy && (
        <Progress
          percent={Math.floor(progress)}
          size="small"
          className="device-tool__progress"
        />
      )}
      <div className="device-tool__layout">
        <nav
          className="device-tool__nav"
          aria-label={
            resource === undefined
              ? words("Data", "数据")
              : label(resource.title)
          }
        >
          {resource !== undefined && (
            <div className="device-tool__nav-title">
              {label(resource.title)}
            </div>
          )}
          {resource?.options?.map((option) => (
            <Button
              key={option.value}
              type="text"
              aria-pressed={values[resource.id] === option.value}
              disabled={busy || saving}
              onClick={() => update(resource.id, option.value)}
            >
              <CheckOutlined
                className="device-tool__resource-mark"
                aria-hidden
              />
              {label(option.title)}
            </Button>
          ))}
        </nav>
        <main className="device-tool__main">
          {selectedResource !== undefined && (
            <h3 className="device-tool__resource-title">
              {label(selectedResource.title)}
            </h3>
          )}
          {selectedFields.length > 0 && (
            <Form layout="inline" className="device-tool__resource-controls">
              {selectedFields.map(renderField)}
            </Form>
          )}
          {error && <Alert type="error" showIcon title={error} />}
          <div className="device-tool__toolbar">
            <Tabs
              activeKey={view === "text" ? "files" : view}
              onChange={(key) => {
                if (key !== "table" && key !== "hex" && key !== "files") return;
                if (key === "files" && !supportsFiles) return;
                const next = key;
                setView(next);
                setPage(1);
                void query(next, 1);
              }}
              items={[
                { key: "table", label: words("Decoded Data", "解析数据") },
                { key: "hex", label: words("HEX", "十六进制视图") },
                ...(supportsFiles
                  ? [{ key: "files", label: words("Files", "文件") }]
                  : []),
              ]}
            />
            <Space wrap>
              <Button
                disabled={busy || saving || result === undefined}
                icon={<DownloadOutlined aria-hidden="true" />}
                onClick={() => void exportFile("raw")}
              >
                {words("Export BIN", "导出 BIN")}
              </Button>
              <Button
                disabled={busy || saving || result === undefined}
                icon={<DownloadOutlined aria-hidden="true" />}
                onClick={() => void exportFile("csv")}
              >
                {words("Export CSV", "导出 CSV")}
              </Button>
            </Space>
          </div>
          {result === undefined ? (
            <Empty
              description={words(
                "Select a data source, check the address, then read the device.",
                "选择数据项，确认从站地址，然后读取设备。",
              )}
            />
          ) : (
            <>
              {view === "table" && (
                <>
                  <Input.Search
                    className="device-tool__search"
                    aria-label={words("Filter data", "筛选数据")}
                    placeholder={words(
                      "Filter names, codes or values",
                      "筛选名称、代码或数值",
                    )}
                    value={search}
                    disabled={busy}
                    onChange={(event) => setSearch(event.target.value)}
                    onSearch={(value) => {
                      setPage(1);
                      void query(view, 1, value);
                    }}
                  />
                  <Table
                    size="small"
                    pagination={false}
                    scroll={{ x: "max-content" }}
                    rowKey="id"
                    dataSource={result.rows}
                    columns={result.columns.map((column) => ({
                      key: column.id,
                      dataIndex: column.id,
                      title: label(column.title),
                    }))}
                    onRow={(row) => ({
                      onClick: () => {
                        setSelection(row.id ?? "");
                        void query(view, page, search, row.id ?? "");
                      },
                      tabIndex: 0,
                      "aria-selected": !!selection && row.id === selection,
                      onKeyDown: (event) => {
                        if (event.key === "Enter") {
                          setSelection(row.id ?? "");
                          void query(view, page, search, row.id ?? "");
                        }
                      },
                    })}
                  />
                </>
              )}
              {view === "hex" && (
                <pre className="device-tool__code">{result.hex ?? ""}</pre>
              )}
              {supportsFiles && (view === "files" || view === "text") && (
                <div className="device-tool__files">
                  {result.files?.map((file) => (
                    <div key={file.id}>
                      <Button
                        type="text"
                        onClick={() => {
                          setSelection(file.id);
                          setView("text");
                          void query("text", 1, "", file.id);
                        }}
                      >
                        {file.name}
                      </Button>
                      <span>{file.size.toLocaleString()} B</span>
                      <Button
                        disabled={saving}
                        onClick={() => void exportFile(file.id)}
                      >
                        {words("Save", "保存")}
                      </Button>
                    </div>
                  ))}
                  {result.text !== undefined && (
                    <pre className="device-tool__code">{result.text}</pre>
                  )}
                </div>
              )}
              {(view === "table" || view === "hex") && (
                <Pagination
                  current={page}
                  pageSize={PAGE_SIZE}
                  total={result.total}
                  showSizeChanger={false}
                  onChange={(value) => {
                    setPage(value);
                    void query(view, value);
                  }}
                />
              )}
              {details && <pre className="device-tool__details">{details}</pre>}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
