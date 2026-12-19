/**
 * WinForm WebView2 传输桥：把 `MamepTransportBridge`（与 Android 同一契约）映射到 `chrome.webview` 消息。
 *
 * 只承载 TCP 字节管道与保持唤醒（见 `apps/winform/WebViewBridge.cs`）。RTU 串口走页面内 Web Serial
 * （P0 已验证 WebView2 原生选择器可用），因此 `listSerialPorts` / `openSerial` 在本桥**本地拒绝**，
 * 而不是把请求发给宿主（能力矩阵如实声明 serialPorts 为 browser-picker）。
 *
 * 契约要点：
 * - 每个请求带 `id`，应答按 `id` 关联；超时必定 reject（宿主无应答不得无限挂起）；
 * - 迟到应答（已超时或已移除）直接忽略，不误配到后续请求；
 * - 入站信封不合法（channel 正确但结构错误）→ 以 `BRIDGE_PAYLOAD_INVALID` 派发给 `error` 监听器，不静默丢弃；
 * - 失败应答以 `WebView2BridgeError`（携带 `code`）reject，供 `toNativeBridgeError` 统一映射。
 */
import type {
  BridgeEventHandlerMap,
  BridgeListenerHandle,
  BridgeOpenSerialParams,
  BridgeOpenTcpParams,
  BridgeWriteParams,
  BridgeKeepScreenOnParams,
  MamepTransportBridge,
  MamepTransportEvent,
} from "@mamep2026/platform-android";
import {
  WEBVIEW2_TRANSPORT_CHANNEL,
  WEBVIEW2_TRANSPORT_VERSION,
  isWebView2TransportMessage,
  webView2EventSchema,
  webView2ResponseSchema,
  type WebView2Request,
  type WebView2TransportMethod,
} from "./webview2-protocol";

/** WebView2 消息面（`window.chrome.webview` 的结构子集；便于单测注入）。 */
export interface WebView2Messaging {
  postMessage(message: unknown): void;
  addEventListener(
    type: "message",
    listener: (event: { readonly data: unknown }) => void,
  ): void;
}

/** 桥层错误：携带稳定错误码（与 Android 原生错误码同源，见 `error-mapping.ts`）。 */
export class WebView2BridgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "WebView2BridgeError";
    this.code = code;
  }
}

export interface WebView2TransportBridgeOptions {
  messaging: WebView2Messaging;
  /** 单次请求超时（毫秒）。默认 10 秒；openTcp 另加连接超时余量。 */
  requestTimeoutMs?: number | undefined;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
/** openTcp 的超时 = 连接超时 + 该余量（宿主侧连接超时先触发并回包）。 */
const OPEN_TIMEOUT_MARGIN_MS = 2_000;

interface PendingRequest {
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** 构造 WinForm 传输桥。消息监听在构造时注册一次（页面生命周期内有效）。 */
export function createWebView2TransportBridge(
  options: WebView2TransportBridgeOptions,
): MamepTransportBridge {
  const { messaging } = options;
  const requestTimeoutMs =
    options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  let sequence = 0;
  const pending = new Map<string, PendingRequest>();
  const listeners: Record<
    MamepTransportEvent,
    Set<(payload: unknown) => void>
  > = {
    data: new Set(),
    closed: new Set(),
    error: new Set(),
  };

  const emit = (event: MamepTransportEvent, payload: unknown): void => {
    for (const handler of listeners[event]) handler(payload);
  };

  const settle = (id: string, failure: WebView2BridgeError | null): void => {
    const entry = pending.get(id);
    if (entry === undefined) return; // 迟到应答：请求已超时或已完成，忽略。
    pending.delete(id);
    clearTimeout(entry.timer);
    if (failure === null) {
      entry.resolve();
    } else {
      entry.reject(failure);
    }
  };

  messaging.addEventListener("message", (event) => {
    if (!isWebView2TransportMessage(event.data)) return; // 非本桥消息。

    const response = webView2ResponseSchema.safeParse(event.data);
    if (response.success) {
      const message = response.data;
      if (message.ok) {
        settle(message.id, null);
      } else {
        settle(
          message.id,
          new WebView2BridgeError(
            message.error?.code ?? "UNKNOWN",
            message.error?.message ?? "bridge request failed",
          ),
        );
      }
      return;
    }

    const eventMessage = webView2EventSchema.safeParse(event.data);
    if (eventMessage.success) {
      emit(eventMessage.data.event, eventMessage.data.payload);
      return;
    }

    // channel 正确但结构非法：契约违规，经 error 通道上报（不静默降级）。
    emit("error", {
      code: "BRIDGE_PAYLOAD_INVALID",
      message: "webview2 bridge received an invalid envelope",
    });
  });

  const request = (
    method: WebView2TransportMethod,
    params: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      sequence += 1;
      const id = `winform-${sequence}`;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(
          new WebView2BridgeError(
            "BRIDGE_TIMEOUT",
            `webview2 bridge request '${method}' timed out`,
          ),
        );
      }, timeoutMs);
      pending.set(id, { resolve: () => resolve(), reject, timer });
      const message: WebView2Request = {
        channel: WEBVIEW2_TRANSPORT_CHANNEL,
        v: WEBVIEW2_TRANSPORT_VERSION,
        type: "request",
        id,
        method,
        params,
      };
      try {
        messaging.postMessage(message);
      } catch (cause) {
        settle(
          id,
          new WebView2BridgeError(
            "BRIDGE_UNAVAILABLE",
            cause instanceof Error ? cause.message : String(cause),
          ),
        );
      }
    });

  return {
    listSerialPorts(): Promise<unknown> {
      return Promise.reject(
        new WebView2BridgeError(
          "UNSUPPORTED_METHOD",
          "WinForm serial uses the page Web Serial path; bridge serial is not available",
        ),
      );
    },
    openSerial(_params: BridgeOpenSerialParams): Promise<void> {
      return Promise.reject(
        new WebView2BridgeError(
          "UNSUPPORTED_METHOD",
          "WinForm serial uses the page Web Serial path; bridge serial is not available",
        ),
      );
    },
    openTcp(params: BridgeOpenTcpParams): Promise<void> {
      return request(
        "openTcp",
        { ...params },
        params.connectTimeoutMs + OPEN_TIMEOUT_MARGIN_MS,
      );
    },
    write(params: BridgeWriteParams): Promise<void> {
      return request("write", { ...params }, requestTimeoutMs);
    },
    close(): Promise<void> {
      return request("close", {}, requestTimeoutMs);
    },
    setKeepScreenOn(params: BridgeKeepScreenOnParams): Promise<void> {
      return request("setKeepScreenOn", { ...params }, requestTimeoutMs);
    },
    addListener<E extends MamepTransportEvent>(
      event: E,
      handler: BridgeEventHandlerMap[E],
    ): Promise<BridgeListenerHandle> {
      const set = listeners[event];
      set.add(handler);
      return Promise.resolve({
        remove: () => {
          set.delete(handler);
          return Promise.resolve();
        },
      });
    },
  };
}
