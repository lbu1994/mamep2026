import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWebView2TransportBridge, type WebView2Messaging } from "./webview2-bridge";

interface SentRequest {
  readonly id: string;
  readonly method: string;
  readonly params: unknown;
}

/** 假 WebView2 消息面：记录页面发出的请求，并可向页面派发宿主消息。 */
function createMessaging() {
  const listeners: Array<(event: { readonly data: unknown }) => void> = [];
  const sent: SentRequest[] = [];
  const messaging: WebView2Messaging = {
    postMessage(message: unknown) {
      sent.push(requestOf(message));
    },
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
  };
  return {
    messaging,
    sent,
    dispatch(data: unknown) {
      for (const listener of listeners) listener({ data });
    },
  };
}

/** 从页面发出的消息中取出请求字段（测试只需 id / method / params）。 */
function requestOf(message: unknown): SentRequest {
  if (typeof message !== "object" || message === null || !("id" in message) || !("method" in message)) {
    throw new Error("request must carry id and method");
  }
  if (typeof message.id !== "string" || typeof message.method !== "string") {
    throw new Error("request id and method must be strings");
  }
  return {
    id: message.id,
    method: message.method,
    params: "params" in message ? message.params : undefined,
  };
}

function okResponse(id: string) {
  return { channel: "mamep-transport", v: 1, type: "response", id, ok: true };
}

describe("WebView2 桥路由（按 id 关联应答）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("乱序应答按 id 结算各自的请求", async () => {
    const fake = createMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });
    let closeSettled = false;
    let keepAwakeSettled = false;

    const close = bridge.close().then(() => {
      closeSettled = true;
    });
    const keepAwake = bridge.setKeepScreenOn({ enabled: true }).then(() => {
      keepAwakeSettled = true;
    });
    const [closeRequest, keepAwakeRequest] = fake.sent;
    if (closeRequest === undefined || keepAwakeRequest === undefined) throw new Error("expected two requests");

    fake.dispatch(okResponse(keepAwakeRequest.id));
    await keepAwake;
    expect(keepAwakeSettled).toBe(true);
    expect(closeSettled).toBe(false);

    fake.dispatch(okResponse(closeRequest.id));
    await close;
    expect(closeSettled).toBe(true);
  });

  it("请求信封携带方法与参数（与宿主协议一致）", () => {
    const fake = createMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });

    void bridge.setKeepScreenOn({ enabled: false });

    expect(fake.sent[0]).toMatchObject({ method: "setKeepScreenOn", params: { enabled: false } });
  });

  it("ok=false 但缺少 error 的应答 → 以 BRIDGE_PAYLOAD_INVALID 经 error 通道上报", async () => {
    const fake = createMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });
    const errors: unknown[] = [];
    await bridge.addListener("error", (payload) => {
      errors.push(payload);
    });

    void bridge.close();
    const request = fake.sent[0];
    if (request === undefined) throw new Error("expected a request");
    fake.dispatch({ channel: "mamep-transport", v: 1, type: "response", id: request.id, ok: false });

    expect(errors).toEqual([expect.objectContaining({ code: "BRIDGE_PAYLOAD_INVALID" })]);
  });

  it("closed 事件派发给监听器，移除后不再收到", async () => {
    const fake = createMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });
    const closedPayloads: unknown[] = [];
    const handle = await bridge.addListener("closed", (payload) => {
      closedPayloads.push(payload);
    });

    fake.dispatch({ channel: "mamep-transport", v: 1, type: "event", event: "closed", payload: { code: "REMOTE_CLOSED" } });
    await handle.remove();
    fake.dispatch({ channel: "mamep-transport", v: 1, type: "event", event: "closed", payload: { code: "X" } });

    expect(closedPayloads).toEqual([{ code: "REMOTE_CLOSED" }]);
  });
});
