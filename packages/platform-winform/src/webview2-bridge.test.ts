import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWebView2TransportBridge,
  WebView2BridgeError,
  type WebView2Messaging,
} from "./webview2-bridge";

interface RecordedRequest {
  readonly channel: string;
  readonly v: number;
  readonly type: string;
  readonly id: string;
  readonly method: string;
  readonly params: unknown;
}

/** 假 WebView2 消息面：记录页面 → 宿主请求，并允许测试向页面派发宿主消息。 */
function createFakeMessaging() {
  const listeners: Array<(event: { readonly data: unknown }) => void> = [];
  const posted: RecordedRequest[] = [];
  const messaging: WebView2Messaging = {
    postMessage(message: unknown) {
      posted.push(message as RecordedRequest);
    },
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
  };
  return {
    messaging,
    posted,
    dispatch(data: unknown) {
      for (const listener of listeners) listener({ data });
    },
  };
}

function lastRequest(posted: RecordedRequest[]): RecordedRequest {
  const request = posted.at(-1);
  if (request === undefined) throw new Error("no request posted");
  return request;
}

describe("createWebView2TransportBridge", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("posts a versioned request envelope and resolves on ok response", async () => {
    const fake = createFakeMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });

    const pending = bridge.openTcp({
      host: "192.168.0.10",
      port: 502,
      connectTimeoutMs: 3000,
    });
    const request = lastRequest(fake.posted);
    expect(request).toMatchObject({
      channel: "mamep-transport",
      v: 1,
      type: "request",
      method: "openTcp",
      params: { host: "192.168.0.10", port: 502, connectTimeoutMs: 3000 },
    });

    fake.dispatch({
      channel: "mamep-transport",
      v: 1,
      type: "response",
      id: request.id,
      ok: true,
    });
    await expect(pending).resolves.toBeUndefined();
  });

  it("rejects with the host error code when the response fails", async () => {
    const fake = createFakeMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });

    const pending = bridge.write({ data: "AQID" });
    const request = lastRequest(fake.posted);
    fake.dispatch({
      channel: "mamep-transport",
      v: 1,
      type: "response",
      id: request.id,
      ok: false,
      error: { code: "NOT_OPEN", message: "tcp connection is not open" },
    });

    const failure = await pending.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(WebView2BridgeError);
    expect(failure).toMatchObject({ code: "NOT_OPEN" });
  });

  it("rejects with BRIDGE_TIMEOUT when the host never answers", async () => {
    const fake = createFakeMessaging();
    const bridge = createWebView2TransportBridge({
      messaging: fake.messaging,
      requestTimeoutMs: 1000,
    });

    const pending = bridge.close();
    const failure = pending.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await failure).toMatchObject({ code: "BRIDGE_TIMEOUT" });
  });

  it("gives openTcp the connect timeout plus a margin before timing out", async () => {
    const fake = createFakeMessaging();
    const bridge = createWebView2TransportBridge({
      messaging: fake.messaging,
      requestTimeoutMs: 1000,
    });

    const pending = bridge.openTcp({
      host: "10.0.0.2",
      port: 502,
      connectTimeoutMs: 5000,
    });
    const failure = pending.catch((error: unknown) => error);

    // 默认 1s 超时不足以覆盖 5s 连接超时 + 余量：此时尚未超时。
    await vi.advanceTimersByTimeAsync(1000);
    const stillPending = await Promise.race([
      failure.then(() => "settled"),
      Promise.resolve("pending"),
    ]);
    expect(stillPending).toBe("pending");

    await vi.advanceTimersByTimeAsync(6000);
    expect(await failure).toMatchObject({ code: "BRIDGE_TIMEOUT" });
  });

  it("ignores a late response after the request already timed out", async () => {
    const fake = createFakeMessaging();
    const bridge = createWebView2TransportBridge({
      messaging: fake.messaging,
      requestTimeoutMs: 1000,
    });

    const pending = bridge.close();
    const failure = pending.catch((error: unknown) => error);
    const request = lastRequest(fake.posted);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await failure).toMatchObject({ code: "BRIDGE_TIMEOUT" });

    // 迟到应答不得抛错，也不得影响后续请求。
    fake.dispatch({
      channel: "mamep-transport",
      v: 1,
      type: "response",
      id: request.id,
      ok: true,
    });
    const next = bridge.close();
    const nextRequest = lastRequest(fake.posted);
    fake.dispatch({
      channel: "mamep-transport",
      v: 1,
      type: "response",
      id: nextRequest.id,
      ok: true,
    });
    await expect(next).resolves.toBeUndefined();
  });

  it("routes host data events to registered listeners and stops after remove", async () => {
    const fake = createFakeMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });
    const received: unknown[] = [];
    const handle = await bridge.addListener("data", (payload) => {
      received.push(payload);
    });

    fake.dispatch({
      channel: "mamep-transport",
      v: 1,
      type: "event",
      event: "data",
      payload: { data: "AQID", bytes: 3 },
    });
    await handle.remove();
    fake.dispatch({
      channel: "mamep-transport",
      v: 1,
      type: "event",
      event: "data",
      payload: { data: "BA==", bytes: 1 },
    });

    expect(received).toEqual([{ data: "AQID", bytes: 3 }]);
  });

  it("surfaces an invalid envelope with the matching channel as BRIDGE_PAYLOAD_INVALID", async () => {
    const fake = createFakeMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });
    const errors: unknown[] = [];
    await bridge.addListener("error", (payload) => {
      errors.push(payload);
    });

    fake.dispatch({
      channel: "mamep-transport",
      v: 1,
      type: "response",
      ok: "yes",
    });

    expect(errors).toEqual([
      expect.objectContaining({ code: "BRIDGE_PAYLOAD_INVALID" }),
    ]);
  });

  it("ignores messages from other channels", async () => {
    const fake = createFakeMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });
    const errors: unknown[] = [];
    await bridge.addListener("error", (payload) => {
      errors.push(payload);
    });

    fake.dispatch({ channel: "some-other-script", payload: 1 });
    fake.dispatch("plain string");

    expect(errors).toEqual([]);
  });

  it("rejects serial methods locally without posting to the host", async () => {
    const fake = createFakeMessaging();
    const bridge = createWebView2TransportBridge({ messaging: fake.messaging });

    await expect(bridge.listSerialPorts()).rejects.toMatchObject({
      code: "UNSUPPORTED_METHOD",
    });
    await expect(
      bridge.openSerial({
        deviceName: "COM4",
        baudRate: 9600,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "off",
      }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_METHOD" });
    expect(fake.posted).toEqual([]);
  });

  it("reports a synchronous postMessage failure as BRIDGE_UNAVAILABLE", async () => {
    const messaging: WebView2Messaging = {
      postMessage() {
        throw new Error("webview closed");
      },
      addEventListener() {
        // 无需派发。
      },
    };
    const bridge = createWebView2TransportBridge({ messaging });

    await expect(bridge.close()).rejects.toMatchObject({
      code: "BRIDGE_UNAVAILABLE",
    });
  });
});
