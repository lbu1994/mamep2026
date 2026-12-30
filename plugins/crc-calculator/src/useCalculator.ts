import { useEffect, useRef, useState } from "react";
import {
  TOOL_LIMITS,
  encodeToolBytes,
  type ViewDefinition,
  type Fields,
  type ActionData,
  type Visibility,
  type FormButton,
  type FormControl,
} from "./model";
import type { FileSource as BinaryFileSource } from "@mamep2026/plugin-sdk";
import { messages } from "./i18n";
import { notify, type Services } from "./services";
import { readPreferences, savePreferences } from "./preferences";

type ToolErrorText = string | ViewDefinition["title"];

class ViewUpdateError extends Error {
  readonly text: ToolErrorText;

  constructor(text: ToolErrorText) {
    super(typeof text === "string" ? text : text["en-US"]);
    this.text = text;
  }
}

function errorText(cause: unknown, fallback: ViewDefinition["title"]) {
  return cause instanceof ViewUpdateError && typeof cause.text !== "string"
    ? cause.text
    : fallback;
}

type FormTool = Extract<ViewDefinition, { mode: "form" }>;
export function useCalculator(
  services: Services,
  pluginId: string,
  tool: FormTool,
) {
  const [initial] = useState(() => readPreferences(services, tool));
  const [values, setValues] = useState(initial.values);
  const [text, setText] = useState(initial.text);
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  const [details, setDetails] = useState("");
  const configurationError = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [configuring, setConfiguring] = useState(tool.fields.length > 0);
  const [progress, setProgress] = useState(0);
  const [file, setFile] = useState<BinaryFileSource | null>(null);
  const fileRef = useRef<BinaryFileSource | null>(null);
  const fileAbort = useRef(new AbortController());
  const mounted = useRef(false);
  const sequence = useRef(0);
  const job = useRef<string | null>(null);
  const current = useRef({ values, text });
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [complete, setComplete] = useState(false);
  const phase = busy ? "running" : complete ? "complete" : "idle";
  const visible = (when?: Visibility) =>
    !when ||
    ("phase" in when
      ? phase === when.phase
      : (values[when.field] === when.equals) !== Boolean(when.negate));
  const invalidate = () => {
    setComplete(false);
    setOutputs({});
  };
  const invoke = async (request: ActionData) => {
    const reply = await services.invoke({
      ...request,
      version: 0,
      viewId: tool.id,
    });
    if (reply.error !== undefined) throw new ViewUpdateError(reply.error);
    return reply;
  };
  const persist = (nextValues: Fields, nextText: string) => {
    current.current = { values: nextValues, text: nextText };
    savePreferences(services, tool, nextValues, nextText);
  };
  const cancel = () => {
    const id = job.current;
    job.current = null;
    if (id !== null)
      void invoke({ event: "cancel", sessionId: id }).catch(() => {});
    setBusy(false);
  };
  const configure = async (next: Fields, changedField?: string) => {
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
      configurationError.current = null;
      persist(patched, current.current.text);
    } catch (cause) {
      if (mounted.current && sequence.current === revision) {
        setDetails("");
        // 自定义参数每次按键都会校验，同一错误修正前只提示一次。
        const message = errorText(cause, messages.configurationFailed);
        if (configurationError.current !== message["en-US"]) {
          configurationError.current = message["en-US"];
          notify(services, message, "error");
        }
      }
    } finally {
      if (mounted.current && sequence.current === revision)
        setConfiguring(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    fileAbort.current = new AbortController();
    if (tool.fields.length > 0) void configure(current.current.values);
    return () => {
      mounted.current = false;
      const id = job.current;
      job.current = null;
      if (id !== null)
        void services
          .invoke({
            version: 0,
            viewId: tool.id,
            event: "cancel",
            sessionId: id,
          })
          .catch(() => {});
      fileAbort.current.abort();
      fileRef.current?.close();
    };
    // This component is keyed by the contribution identity; fields never capture a different tool.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, pluginId, tool.id]);
  const chooseFile = async (
    control: Extract<FormControl, { type: "fileInput" }>,
    dropped?: File,
  ) => {
    if (
      !services.context.env.hasPermission("file-read") ||
      services.openBinaryFile === undefined
    ) {
      notify(services, control.unavailable, "error");
      return;
    }
    try {
      const selected = await services.openBinaryFile(
        fileAbort.current.signal,
        dropped,
      );
      if (
        !mounted.current ||
        job.current !== null ||
        !services.context.env.hasPermission("file-read")
      ) {
        selected?.close();
        return;
      }
      if (selected !== null) {
        fileRef.current?.close();
        fileRef.current = selected;
        setFile(selected);
        invalidate();
      }
    } catch {
      if (mounted.current) notify(services, messages.fileFailed, "error");
    }
  };
  const run = async (
    action: Extract<FormButton["action"], { type: "run" }>,
  ) => {
    if (job.current !== null || configuring) return;
    if (action.input?.type === "file" && file === null) {
      notify(services, action.input.missing, "error");
      return;
    }
    const bytes =
      action.input?.type === "text" ? new TextEncoder().encode(text) : null;
    if (
      action.input?.type === "text" &&
      bytes !== null &&
      bytes.length > TOOL_LIMITS.textBytes
    ) {
      notify(services, action.input.tooLarge, "error");
      return;
    }
    const id = `${Date.now()}-${++sequence.current}`;
    job.current = id;
    setActiveAction(action.id);
    setBusy(true);
    invalidate();
    setProgress(0);
    try {
      const source = action.input?.type;
      const sourceParams = source ? { source } : {};
      await invoke({
        event: "start",
        sessionId: id,
        values,
        actionId: action.id,
        ...sourceParams,
      });
      const size = bytes?.length ?? (source === "file" ? (file?.size ?? 0) : 0);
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
          ...sourceParams,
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
        setComplete(true);
        setOutputs(reply.outputs ?? {});
        if (reply.details !== undefined) setDetails(reply.details);
        if (reply.values) {
          const patched = { ...values, ...reply.values };
          setValues(patched);
          persist(patched, text);
        }
        setProgress(100);
      }
    } catch (cause) {
      if (job.current === id) {
        notify(services, errorText(cause, messages.calculationFailed), "error");
        // Release the accumulator after a services read failure; revoked runtimes may reject cleanup.
        void invoke({ event: "cancel", sessionId: id }).catch(() => {});
      }
    } finally {
      if (job.current === id) {
        job.current = null;
        setBusy(false);
      }
    }
  };
  const onField = (id: string, value: string | boolean) => {
    const next = { ...values, [id]: value };
    setValues(next);
    invalidate();
    persist(next, text);
    void configure(next, id);
  };
  const onText = (next: string, tooLarge: ViewDefinition["title"]) => {
    if (new TextEncoder().encode(next).length > TOOL_LIMITS.textBytes) {
      notify(services, tooLarge, "error");
      return;
    }
    setText(next);
    invalidate();
    persist(values, next);
  };
  const onAction = (action: FormButton["action"]) => {
    switch (action.type) {
      case "run":
        void run(action);
        break;
      case "cancel":
        cancel();
        break;
      case "clearInput":
        setText("");
        invalidate();
        fileRef.current?.close();
        fileRef.current = null;
        setFile(null);
        persist(values, "");
        break;
    }
  };
  const onCopy = async (
    control: Extract<FormControl, { type: "output" }>,
    value: string,
  ) => {
    if (!control.copy) return;
    try {
      const result = await services.copyTextToClipboard(value);
      if (!mounted.current) return;
      if (result.ok) notify(services, control.copy.copied, "success");
      else notify(services, control.copy.failed, "error");
    } catch {
      if (mounted.current) notify(services, control.copy.failed, "error");
    }
  };
  return {
    values,
    text,
    file: file && { name: file.name, size: file.size },
    outputs,
    details,
    progress,
    busy,
    configuring,
    activeAction,
    visible,
    onField,
    onText,
    onFile: chooseFile,
    onAction,
    onCopy,
    fileEnabled:
      services.openBinaryFile !== undefined &&
      services.context.env.hasPermission("file-read"),
  };
}
export type CalculatorState = ReturnType<typeof useCalculator>;
