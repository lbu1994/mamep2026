import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { App as AntApp, theme } from "antd";
import { z } from "zod";
import {
  decodeToolBytes,
  TOOL_LIMITS,
  keybindingsSchema,
  isPluginMessageWithinBudget,
  type PageContribution,
  type PageThemeSnapshot,
} from "@mamep2026/plugin-api/host";
import { useAppStore } from "../../state/app-store";
import type { AppHost } from "../../host/host";
import { useIsMobileLayout } from "../../shared/layout/breakpoints";
import { isAnyModalOpen, isTextInputTarget } from "../../shared/keyboard/guards";
import { createPageSession } from "./page-session";
import { closePageHooks, useToolWindows } from "./tool-windows";

const envelope = z
  .object({
    version: z.literal(0),
    requestId: z.number().int().positive(),
    method: z.string().max(40),
    payload: z.unknown(),
  })
  .strict();
function pageCapabilities(host: AppHost) {
  const wasm = typeof WebAssembly !== "undefined";
  return [
    "plugin-page",
    "file-write",
    "transferable-buffer",
    typeof Worker === "function" && "isolated-worker",
    wasm && "wasm",
    wasm &&
      "Suspending" in WebAssembly &&
      "promising" in WebAssembly &&
      "wasm-jspi",
    host.deviceTransfer && "device-transfer",
    host.capabilities.modbusRtu && "modbus-rtu",
    host.capabilities.modbusTcp && "modbus-tcp",
    host.capabilities.clipboard && "clipboard",
    host.openBinaryFile && "file-read",
  ].filter(Boolean);
}
function pageResources(
  access: NonNullable<ReturnType<AppHost["pluginRegistry"]["pageAccess"]>>,
  entry: string,
) {
  const resources = Object.fromEntries(
    access.resources.map((item) => [
      item.path,
      item.encoding === "utf-8" ? item.content : decodeToolBytes(item.content),
    ]),
  );
  const source = resources[entry];
  if (typeof source !== "string") throw new Error("Missing page entry.");
  const workers = Object.fromEntries(
    (access.manifest.workers ?? []).map((worker) => [
      worker.id,
      resources[worker.entry],
    ]),
  );
  return { resources, source, workers };
}

function usePagePalette() {
  const mode = useAppStore((state) => state.theme);
  const { token: t } = theme.useToken();
  const mobileLayout = useIsMobileLayout();
  return JSON.stringify({
    mobileLayout,
    mode,
    fontFamily: t.fontFamily,
    fontSize: t.fontSize,
    colors: {
      primary: t.colorPrimary,
      text: t.colorText,
      textSecondary: t.colorTextSecondary,
      background: t.colorBgLayout,
      surface: t.colorBgContainer,
      elevated: t.colorBgElevated,
      disabled: t.colorTextDisabled,
      divider: t.colorBorderSecondary,
      border: t.colorBorder,
      success: t.colorSuccess,
      warning: t.colorWarning,
      error: t.colorError,
    },
  } satisfies PageThemeSnapshot);
}

export function PluginPageHost({
  host,
  page,
  pluginId,
  isActive,
  windowKey,
  settings = false,
}: {
  host: AppHost;
  page: PageContribution;
  pluginId: string;
  isActive: boolean;
  windowKey?: string;
  settings?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const { i18n } = useTranslation();
  const { message } = AntApp.useApp();
  const workspace = useAppStore((state) => state.workspace.workspaceId);
  const language = i18n.language;
  const title = language.startsWith("zh")
    ? (page.title["zh-CN"] ?? page.title["en-US"])
    : page.title["en-US"];
  const palette = usePagePalette();
  const state = useRef({ isActive, language, palette, title, message });
  const send = useRef<(type: string, value?: unknown) => void>(() => {});
  useEffect(() => {
    const prev = state.current;
    state.current = { isActive, language, palette, title, message };
    if (prev.language !== language) send.current("language", language);
    if (prev.palette !== palette) send.current("theme", JSON.parse(palette));
    if (prev.isActive !== isActive) send.current("active", isActive);
    const frame = ref.current?.querySelector("iframe");
    if (frame) frame.title = title;
  }, [isActive, language, palette, title, message]);
  const { id, entry } = page;
  const requirements = page.requiredCapabilities.join(",");
  useEffect(() => {
    let stopped = false;
    let cleanup = () => {};
    function stop() {
      if (!stopped) {
        stopped = true;
        cleanup();
      }
    }
    function fail(cause: unknown) {
      if (stopped) return;
      stop();
      setError(cause instanceof Error ? cause.message : String(cause));
    }
    async function start() {
      const runtime = await host.loadPageRuntime?.();
      if (stopped) return;
      const container = ref.current;
      const access = host.pluginRegistry.pageAccess(pluginId);
      if (!container || !runtime || !access)
        throw new Error("Page is unavailable.");
      const capabilities = pageCapabilities(host);
      const missing = requirements
        .split(",")
        .filter((value) => value && !capabilities.includes(value));
      if (missing.length) throw new Error("Unavailable: " + missing.join(", "));
      const { resources, source, workers } = pageResources(access, entry);
      const { port1, port2 } = new MessageChannel();
      let closing = false;
      const active = () =>
        state.current.isActive &&
        !closing &&
        (!windowKey || useToolWindows.getState().active === windowKey);
      const session = createPageSession(
        host,
        pluginId,
        access,
        runtime.preferences,
        active,
        settings,
        () => state.current,
      );
      const post = (type: string, value?: unknown) =>
        port1.postMessage({ version: 0, type, value });
      send.current = post;
      const off = host.subscribeConnectionState((status) => {
        if (status !== "connected") session.invalidate();
        post("connection", session.connection());
      });
      const bindings = keybindingsSchema
        .safeParse(access.manifest.contributes.keybindings)
        .data?.filter((k) => k.page === id);
      const held = new Set<string>();
      const release = () => {
        held.clear();
        post("release");
      };
      const keyboard = (event: KeyboardEvent) => {
        const binding = bindings?.find((item) => item.key === event.key);
        if (!binding || !active() || !session.current() || event.isComposing)
          return;
        const pressed = event.type === "keydown";
        if (
          pressed &&
          (event.repeat ||
            (event.key === "Enter" &&
              event.target instanceof HTMLElement &&
              !!event.target.closest("button,[role=button]")) ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            isAnyModalOpen() ||
            isTextInputTarget(event.target))
        )
          return;
        if (pressed) held.add(event.key);
        else if (!held.delete(event.key)) return;
        if (binding.preventDefault) {
          event.preventDefault();
          event.stopPropagation();
        }
        post("key", { key: event.key, pressed });
      };
      window.addEventListener("keydown", keyboard, true);
      window.addEventListener("keyup", keyboard, true);
      window.addEventListener("blur", release);
      let last = performance.now(),
        windowStart = last,
        messages = 0;
      const pending = new Set<number>();
      const visibility = () => {
        last = performance.now();
        release();
      };
      document.addEventListener("visibilitychange", visibility);
      const heartbeat = setInterval(() => {
        if (document.hidden) {
          last = performance.now();
          return;
        }
        if (performance.now() - last > 15000) fail("Page timed out.");
        else post("ping");
      }, 5000);
      let done = () => {};
      let close: Promise<void> | undefined;
      if (windowKey)
        closePageHooks.set(
          windowKey,
          () =>
            (close ??= new Promise<void>((resolve) => {
              closing = true;
              const timer = setTimeout(resolve, 750);
              done = () => {
                clearTimeout(timer);
                resolve();
              };
              post("dispose");
            })),
        );
      let remove = () => {};
      cleanup = () => {
        if (windowKey) closePageHooks.delete(windowKey);
        done();
        clearInterval(heartbeat);
        off();
        session.dispose();
        document.removeEventListener("visibilitychange", visibility);
        window.removeEventListener("keydown", keyboard, true);
        window.removeEventListener("keyup", keyboard, true);
        window.removeEventListener("blur", release);
        send.current = () => {};
        port1.close();
        port2.close();
        remove();
      };
      port1.onmessage = ({ data }) => {
        if (stopped) return;
        const time = performance.now();
        if (time - windowStart >= 1000) {
          windowStart = time;
          messages = 0;
        }
        if (data?.version !== 0 || ++messages > 1024)
          return fail("Invalid or excessive page messages.");
        if (data.type === "ready" || data.type === "pong") {
          last = performance.now();
          return;
        }
        if (data.type === "disposed") {
          done();
          return;
        }
        if (data.type === "failed") {
          fail(String(data.message).slice(0, 512));
          return;
        }
        const parsed = envelope.safeParse(data);
        if (
          !parsed.success ||
          pending.size >= 32 ||
          pending.has(data.requestId)
        )
          return fail("Invalid page message.");
        const { requestId, method, payload } = parsed.data;
        pending.add(requestId);
        const reply = (value: unknown, error?: string, category?: string) => {
          pending.delete(requestId);
          if (session.current())
            port1.postMessage({
              version: 0,
              type: "reply",
              requestId,
              value,
              error,
              category,
            });
        };
        // Storage and copy accept a full text field plus the message envelope.
        const limit =
          method === "storage" || method === "copy"
            ? TOOL_LIMITS.textBytes * 2 + 4096
            : undefined;
        if (
          !(method === "fileOpen" && payload instanceof File) &&
          !isPluginMessageWithinBudget(data, limit)
        ) {
          reply(undefined, "Invalid page payload or message size exceeded.");
          return;
        }
        void session.request(method, payload).then(
          (value) => reply(value),
          (cause: unknown) =>
            reply(
              undefined,
              cause instanceof Error ? cause.message : String(cause),
              cause instanceof Error && "category" in cause
                ? String(cause.category)
                : undefined,
            ),
        );
      };
      remove = runtime.attach(
        container,
        state.current.title,
        source,
        {
          pageId: id,
          instanceId: crypto.randomUUID(),
          platform: host.platform,
          permissions: access.permissions,
          capabilities,
          active: active(),
          theme: JSON.parse(state.current.palette),
          language: state.current.language,
          connection: session.connection(),
          workers,
          resources,
        },
        port2,
        fail,
      );
    }
    void start().catch(fail);
    return stop;
  }, [
    host,
    pluginId,
    id,
    entry,
    requirements,
    windowKey,
    workspace,
    settings,
    attempt,
  ]);
  return (
    <div
      ref={ref}
      style={{ width: "100%", height: "100%", overflow: "hidden" }}
    >
      {error && (
        <div role="alert">
          {error}{" "}
          <button
            type="button"
            onClick={() => {
              setError("");
              retry(attempt + 1);
            }}
          >
            {language.startsWith("zh") ? "重试" : "Retry"}
          </button>
        </div>
      )}
    </div>
  );
}
