/**
 * WinForm WebView2 字节传输桥的版本化信封（与 `apps/winform/WebViewBridge.cs` 同源）。
 *
 * 信封：`{ channel: "mamep-transport", v: 0, type: "request" | "response" | "event", ... }`。
 * 入站一律经 Zod 校验（AGENTS.md §5：跨进程 / 跨 Webview 消息必须版本化 Schema + 运行时校验）。
 * `channel` 不匹配的消息不属于本桥（页面其他脚本也可能 postMessage），由调用方直接忽略。
 */
import { z } from "zod";

export const WEBVIEW2_TRANSPORT_CHANNEL = "mamep-transport";
export const WEBVIEW2_TRANSPORT_VERSION = 0;

/** 桥方法白名单（与 C# `WebViewBridge.DispatchAsync` 一一对应；新增方法须两端同时登记）。 */
export const WEBVIEW2_TRANSPORT_METHODS = [
  "openTcp",
  "write",
  "close",
  "setKeepScreenOn",
] as const;
export type WebView2TransportMethod = (typeof WEBVIEW2_TRANSPORT_METHODS)[number];

/** 宿主事件白名单（与 `MamepTransportEvent` 一致）。 */
export const WEBVIEW2_TRANSPORT_EVENTS = ["data", "closed", "error"] as const;

const errorPayloadSchema = z.object({
  code: z.string().min(1),
  message: z.string(),
});

const envelopeBaseShape = {
  channel: z.literal(WEBVIEW2_TRANSPORT_CHANNEL),
  v: z.literal(WEBVIEW2_TRANSPORT_VERSION),
};

/** 应答：`ok=false` 必须携带 `error`（否则视为契约违规）。 */
export const webView2ResponseSchema = z
  .object({
    ...envelopeBaseShape,
    type: z.literal("response"),
    id: z.string().min(1),
    ok: z.boolean(),
    error: errorPayloadSchema.optional(),
  })
  .refine((message) => message.ok || message.error !== undefined, {
    message: "failed response must carry error",
  });
export type WebView2Response = z.infer<typeof webView2ResponseSchema>;

/** 宿主事件：`payload` 的形状由 `CapacitorTcpTransport` 按事件名再次校验（bridge-contract）。 */
export const webView2EventSchema = z.object({
  ...envelopeBaseShape,
  type: z.literal("event"),
  event: z.enum(WEBVIEW2_TRANSPORT_EVENTS),
  payload: z.unknown(),
});
export type WebView2Event = z.infer<typeof webView2EventSchema>;

/** 页面 → 宿主请求（由 `createWebView2TransportBridge` 构造，不在入站校验）。 */
export interface WebView2Request {
  readonly channel: typeof WEBVIEW2_TRANSPORT_CHANNEL;
  readonly v: typeof WEBVIEW2_TRANSPORT_VERSION;
  readonly type: "request";
  readonly id: string;
  readonly method: WebView2TransportMethod;
  readonly params: Record<string, unknown>;
}

/** 判断入站消息是否属于本桥（channel 匹配）；非对象或其他 channel 返回 false。 */
export function isWebView2TransportMessage(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    "channel" in data &&
    data.channel === WEBVIEW2_TRANSPORT_CHANNEL
  );
}
