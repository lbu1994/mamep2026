import { useEffect, useEffectEvent, useRef, useState } from "react";
import Button from "antd/es/button";
import Input from "antd/es/input";
import Segmented from "antd/es/segmented";
import Alert from "antd/es/alert";
import HomeFilled from "@ant-design/icons/es/icons/HomeFilled";
import CaretUpFilled from "@ant-design/icons/es/icons/CaretUpFilled";
import CaretDownFilled from "@ant-design/icons/es/icons/CaretDownFilled";
import { useTranslation } from "react-i18next";
import type {
  ToolDefinition,
  ToolPanel,
  ToolReply,
  ToolRequest,
} from "@mamep2026/plugin-api";
import type { AppHost } from "../host";
import { readToolState, saveToolState } from "../plugin/tool-state";
import { isAnyModalOpen, isTextInputTarget } from "../keyboard/guards";
import { ToolPixelDisplay } from "./ToolPixelDisplay";
import "./interactive-plugin-tool.css";

type Session = { id: string; stopping: boolean; abort: boolean };
const panelIcons = {
  home: HomeFilled,
  up: CaretUpFilled,
  down: CaretDownFilled,
};
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

/** Use familiar keycap labels while retaining standard ARIA key names. */
function shortcutLabel(shortcut: string): string {
  if (shortcut === "ArrowUp") return "↑";
  if (shortcut === "ArrowDown") return "↓";
  if (shortcut === "Escape") return "Esc";
  return shortcut;
}

/** Render a declared panel; device exchange remains in the host's authorized scheduler. */
export function InteractivePluginTool({
  host,
  pluginId,
  tool,
  panel,
  isActive,
}: {
  host: AppHost;
  pluginId: string;
  tool: Extract<ToolDefinition, { mode?: undefined }>;
  panel: ToolPanel;
  isActive: boolean;
}) {
  const { i18n } = useTranslation();
  const label = (title: ToolDefinition["title"]) =>
    i18n.language.startsWith("zh")
      ? (title["zh-CN"] ?? title["en-US"])
      : title["en-US"];
  const [values, setValues] = useState(
    () => readToolState(pluginId, tool).values,
  );
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(true);
  const [error, setError] = useState("");
  const [reply, setReply] = useState<ToolReply>({});
  const active = useRef<Session | null>(null);
  const panelElement = useRef<HTMLElement | null>(null);
  const mounted = useRef(false);
  const held = useRef(new Map<string, string>());
  const keyTail = useRef<Promise<void>>(Promise.resolve());
  const queuedKeys = useRef(0);
  const display = tool.sections
    .flatMap((section) => section.controls)
    .find((control) => control.type === "pixelDisplay");
  const scaleField = tool.fields.find((field) => field.id === panel.scaleField);
  const addressField = tool.fields.find(
    (field) => field.id === panel.addressField,
  );
  const invoke = async (
    session: Session,
    request: Omit<ToolRequest, "version" | "toolId" | "sessionId">,
  ) => {
    const result = await host.pluginRegistry.invokeTool(pluginId, {
      version: 0,
      toolId: tool.id,
      sessionId: session.id,
      ...request,
    });
    if (result.error)
      throw new Error(
        typeof result.error === "string" ? result.error : label(result.error),
      );
    return result;
  };
  const sendKeys = () => {
    const session = active.current;
    if (!session || session.stopping || session.abort) return;
    const keys = [...new Set(held.current.values())];
    if (queuedKeys.current >= 24) {
      session.stopping = true;
      setError("Key input queue is full. Ending the device session.");
      return;
    }
    queuedKeys.current++;
    keyTail.current = keyTail.current
      .then(async () => {
        if (active.current === session && !session.stopping && !session.abort)
          await invoke(session, { event: "input", keys });
      })
      .catch((cause: unknown) => {
        session.stopping = true;
        if (mounted.current) setError(message(cause));
      })
      .finally(() => {
        queuedKeys.current--;
      });
  };
  const release = () => {
    if (!held.current.size) return;
    held.current.clear();
    sendKeys();
  };
  const press = (source: string, key: string | null) => {
    if (!active.current || active.current.stopping) return;
    if (key !== null && !reply.inputReady) return;
    if ((held.current.get(source) ?? null) === key) return;
    if (key === null) held.current.delete(source);
    else held.current.set(source, key);
    sendKeys();
  };
  const releaseFromEffect = useEffectEvent(() => release());
  const keyDownFromEffect = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (
      !isActive ||
      document.hidden ||
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.metaKey
    )
      return;
    if (
      isAnyModalOpen() ||
      isTextInputTarget(target) ||
      target?.closest(
        "input, textarea, select, [role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox'], .ant-segmented",
      )
    ) {
      release();
      return;
    }
    // Keep Enter activation for ordinary application controls. Panel keys use
    // their declared mapping, so Enter cannot activate a focused motor button.
    if (
      event.key === "Enter" &&
      target?.closest("button:not(.device-panel__key)")
    )
      return;
    const button = panel.buttons.find((item) => item.shortcut === event.key);
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) press(`key:${event.code}`, button.id);
  });
  const keyUpFromEffect = useEffectEvent((event: KeyboardEvent) => {
    if (!held.current.has(`key:${event.code}`)) return;
    event.preventDefault();
    event.stopPropagation();
    press(`key:${event.code}`, null);
  });
  useEffect(() => {
    if (!isActive) {
      releaseFromEffect();
      return;
    }
    const keyDown = (event: KeyboardEvent) => keyDownFromEffect(event);
    const keyUp = (event: KeyboardEvent) => keyUpFromEffect(event);
    const focusChanged = (event: FocusEvent) => {
      if (isAnyModalOpen() || isTextInputTarget(event.target))
        releaseFromEffect();
    };
    window.addEventListener("keydown", keyDown, true);
    window.addEventListener("keyup", keyUp, true);
    window.addEventListener("focusin", focusChanged);
    return () => {
      window.removeEventListener("keydown", keyDown, true);
      window.removeEventListener("keyup", keyUp, true);
      window.removeEventListener("focusin", focusChanged);
      releaseFromEffect();
    };
  }, [isActive]);
  useEffect(() => {
    mounted.current = true;
    const releaseKeys = () => releaseFromEffect();
    const onVisibility = () => {
      if (document.hidden) releaseFromEffect();
    };
    window.addEventListener("blur", releaseKeys);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      mounted.current = false;
      releaseFromEffect();
      if (active.current) active.current.stopping = true;
      window.removeEventListener("blur", releaseKeys);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [host]);

  const start = async () => {
    if (
      active.current ||
      !host.deviceTransfer ||
      !host.pluginRegistry.canUseDeviceTool(pluginId)
    )
      return;
    const address = String(values[panel.addressField]);
    if (
      !/^\d{1,3}$/.test(address) ||
      Number(address) < 1 ||
      Number(address) > 255
    ) {
      setError("Device address must be an integer from 1 to 255.");
      return;
    }
    const session: Session = {
      id: crypto.randomUUID(),
      stopping: false,
      abort: false,
    };
    active.current = session;
    panelElement.current?.focus({ preventScroll: true });
    setBusy(true);
    setError("");
    setStale(false);
    setReply((previous) => ({ ...previous, inputReady: false }));
    let token: string | undefined;
    let cancelled = false;
    let connectionLost = false;
    let unsubscribeConnection: (() => void) | undefined;
    try {
      const opened = await host.deviceTransfer({
        version: 0,
        action: "open",
        pluginId,
        unitAddress: Number(address),
      });
      if (!opened.ok)
        throw new Error(opened.error.technicalMessage ?? opened.error.code);
      token = opened.value.token;
      if (!token) throw new Error("Device session did not return a token.");
      // A token belongs to one connection. Reconnecting cannot revive it.
      unsubscribeConnection = host.subscribeConnectionState((state) => {
        if (state !== "connected") connectionLost = true;
      });
      let next = await invoke(session, { event: "start", values });
      const deadline = performance.now() + 15 * 60 * 1000;
      while (!session.abort) {
        if (!host.pluginRegistry.canUseDeviceTool(pluginId))
          throw new Error("Device tool access was revoked.");
        if (performance.now() >= deadline) session.stopping = true;
        if (session.stopping && !cancelled) {
          release();
          await invoke(session, { event: "cancel" });
          cancelled = true;
        }
        if (mounted.current && active.current === session)
          setReply((previous) => ({ ...previous, ...next }));
        if (next.complete) break;
        if (next.exchange) {
          connectionLost ||=
            host.getCommProperties().connectionState !== "connected";
          if (connectionLost) {
            // Advance the plugin's display without submitting device requests.
            await new Promise<void>((resolve) =>
              window.setTimeout(resolve, 50),
            );
            next = await invoke(session, {
              event: "receive",
              failure:
                "Device connection was lost. End this session before starting another.",
            });
            continue;
          }
          const response = await host.deviceTransfer({
            version: 0,
            action: "exchange",
            pluginId,
            token,
            request: next.exchange,
          });
          if (!response.ok) {
            if (
              !connectionLost &&
              ![
                "timeout",
                "transport",
                "connection",
                "protocol",
                "modbus-exception",
              ].includes(response.error.category)
            )
              throw new Error(
                response.error.technicalMessage ?? response.error.code,
              );
            next = await invoke(session, {
              event: "receive",
              failure: response.error.technicalMessage ?? response.error.code,
            });
          } else
            next = await invoke(session, {
              event: "receive",
              response: response.value.pdu ?? [],
            });
        } else {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
          next = await invoke(session, { event: "tick" });
        }
      }
    } catch (cause) {
      session.abort = true;
      if (mounted.current)
        setError(`${message(cause)} Key release could not be confirmed.`);
      else host.pushMessage("warning", "errors.internal", message(cause));
    } finally {
      unsubscribeConnection?.();
      release();
      try {
        await invoke(session, { event: "release" });
      } catch {
        /* A revoked plugin cannot receive cleanup. */
      }
      if (token && !connectionLost) {
        try {
          const closed = await host.deviceTransfer({
            version: 0,
            action: "close",
            pluginId,
            token,
          });
          if (!closed.ok && mounted.current)
            setError(closed.error.technicalMessage ?? closed.error.code);
        } catch (cause) {
          if (mounted.current) setError(message(cause));
        }
      }
      if (active.current === session) active.current = null;
      if (mounted.current) {
        setBusy(false);
        setStale(true);
      }
    }
  };
  const change = (field: string, value: string) => {
    const next = { ...values, [field]: value };
    setValues(next);
    saveToolState(pluginId, tool, next, "");
  };
  if (!display || display.type !== "pixelDisplay") return null;
  return (
    <section
      ref={panelElement}
      tabIndex={-1}
      className="device-panel"
      aria-label={label(tool.title)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) release();
      }}
    >
      <header className="device-panel__header">
        <h2>{label(tool.title)}</h2>
        <label>
          {addressField && label(addressField.title)}
          <Input
            value={String(values[panel.addressField])}
            disabled={busy}
            onChange={(event) => change(panel.addressField, event.target.value)}
          />
        </label>
        <Button
          onClick={() => {
            if (active.current) active.current.stopping = true;
            else void start();
          }}
          disabled={
            !busy &&
            (!host.deviceTransfer ||
              !host.pluginRegistry.canUseDeviceTool(pluginId))
          }
        >
          {label(busy ? panel.stopTitle : panel.startTitle)}
        </Button>
      </header>
      {error && <Alert type="error" showIcon title={error} />}
      <div className="device-panel__display-toolbar">
        <Segmented
          className="device-panel__scale"
          aria-label={scaleField ? label(scaleField.title) : undefined}
          value={String(values[panel.scaleField])}
          options={
            scaleField?.options?.map((option) => ({
              label: label(option.title),
              value: option.value,
            })) ?? []
          }
          onChange={(value) => change(panel.scaleField, String(value))}
        />
        <div className="device-panel__indicators">
          {panel.indicators.map((indicator) => {
            const state = reply.indicators?.[indicator.id];
            const status =
              state?.state === "unavailable"
                ? "unavailable"
                : stale
                  ? "unknown"
                  : (state?.state ?? "unknown");
            return (
              <div
                key={indicator.id}
                data-state={status}
                data-lit={!stale && state?.lit ? "true" : "false"}
                title={label(indicator.description)}
                aria-label={`${label(indicator.title)}: ${label(panel.stateTitles[status])}`}
              >
                <span
                  className={`device-panel__led${!stale && state?.lit ? " device-panel__led--lit" : ""}`}
                  aria-hidden
                />
                <strong>{label(indicator.title)}</strong>
              </div>
            );
          })}
        </div>
      </div>
      <div className="device-panel__body">
        <div className="device-panel__display-column">
          <div
            className="device-panel__screen"
            tabIndex={0}
            aria-label={label(display.title)}
          >
            <ToolPixelDisplay
              width={display.width}
              height={display.height}
              frame={reply.pixelFrame}
              title={label(display.title)}
              scale={Number(values[panel.scaleField]) || 1}
            />
          </div>
        </div>
        <div className="device-panel__buttons">
          {(panel.buttonGroups ?? [{ id: "", title: undefined }]).map(
            (group) => (
              <section
                key={group.id}
                className="device-panel__button-group"
                aria-label={group.title ? label(group.title) : undefined}
              >
                {group.title && <h3>{label(group.title)}</h3>}
                <div className="device-panel__button-grid">
                  {panel.buttons
                    .filter((button) => (button.group ?? "") === group.id)
                    .map((button) => {
                      const Icon = button.icon
                        ? panelIcons[button.icon]
                        : undefined;
                      return (
                        <Button
                          key={button.id}
                          className={`device-panel__key device-panel__key--${button.style ?? "default"}`}
                          aria-label={label(button.title)}
                          aria-keyshortcuts={button.shortcut}
                          title={
                            button.shortcut
                              ? `${label(button.title)} (${shortcutLabel(button.shortcut)})`
                              : button.icon
                                ? label(button.title)
                                : undefined
                          }
                          danger={button.style === "danger"}
                          type={
                            button.style === "primary" ? "primary" : "default"
                          }
                          disabled={!busy || !reply.inputReady}
                          style={{
                            gridRow: button.row,
                            gridColumn: `${button.column} / span ${button.span ?? 1}`,
                          }}
                          onClick={(event) => {
                            if (event.detail === 0) {
                              const session = active.current;
                              press("accessible", button.id);
                              window.setTimeout(() => {
                                if (active.current === session)
                                  press("accessible", null);
                              }, 100);
                            }
                          }}
                          onPointerDown={(event) => {
                            if (event.button !== 0) return;
                            event.currentTarget.setPointerCapture(
                              event.pointerId,
                            );
                            press(`pointer:${event.pointerId}`, button.id);
                          }}
                          onPointerUp={(event) =>
                            press(`pointer:${event.pointerId}`, null)
                          }
                          onPointerCancel={(event) =>
                            press(`pointer:${event.pointerId}`, null)
                          }
                          onLostPointerCapture={(event) =>
                            press(`pointer:${event.pointerId}`, null)
                          }
                          onKeyDown={(event) => {
                            if (event.key === " " || event.key === "Enter") {
                              event.preventDefault();
                              if (!event.repeat)
                                press(`button:${event.code}`, button.id);
                            }
                          }}
                          onKeyUp={(event) => {
                            if (event.key === " " || event.key === "Enter") {
                              event.preventDefault();
                              press(`button:${event.code}`, null);
                            }
                          }}
                        >
                          <span className="device-panel__key-content">
                            {Icon ? (
                              <Icon
                                className="device-panel__button-icon"
                                aria-hidden
                              />
                            ) : (
                              <span className="device-panel__button-label">
                                {label(button.displayTitle ?? button.title)}
                              </span>
                            )}
                            {button.shortcut && (
                              <kbd
                                className="device-panel__shortcut"
                                aria-hidden
                              >
                                {shortcutLabel(button.shortcut)}
                              </kbd>
                            )}
                          </span>
                        </Button>
                      );
                    })}
                </div>
              </section>
            ),
          )}
        </div>
      </div>
    </section>
  );
}
