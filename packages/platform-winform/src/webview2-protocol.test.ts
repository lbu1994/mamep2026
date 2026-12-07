import { describe, expect, it } from "vitest";
import {
  WEBVIEW2_TRANSPORT_EVENTS,
  WEBVIEW2_TRANSPORT_METHODS,
  isWebView2TransportMessage,
  webView2EventSchema,
  webView2ResponseSchema,
} from "./webview2-protocol";

describe("webView2ResponseSchema", () => {
  it("接受成功应答", () => {
    expect(
      webView2ResponseSchema.safeParse({ channel: "mamep-transport", v: 1, type: "response", id: "r-1", ok: true })
        .success,
    ).toBe(true);
  });

  it("接受带错误码的失败应答", () => {
    expect(
      webView2ResponseSchema.safeParse({
        channel: "mamep-transport",
        v: 1,
        type: "response",
        id: "r-2",
        ok: false,
        error: { code: "NOT_OPEN", message: "tcp connection is not open" },
      }).success,
    ).toBe(true);
  });

  it("失败应答缺少 error 视为契约违规", () => {
    expect(
      webView2ResponseSchema.safeParse({ channel: "mamep-transport", v: 1, type: "response", id: "r-3", ok: false })
        .success,
    ).toBe(false);
  });

  it("空错误码或版本不匹配被拒绝", () => {
    expect(
      webView2ResponseSchema.safeParse({
        channel: "mamep-transport",
        v: 1,
        type: "response",
        id: "r-4",
        ok: false,
        error: { code: "", message: "x" },
      }).success,
    ).toBe(false);
    expect(
      webView2ResponseSchema.safeParse({ channel: "mamep-transport", v: 2, type: "response", id: "r-5", ok: true })
        .success,
    ).toBe(false);
  });
});

describe("webView2EventSchema", () => {
  it.each(["data", "closed", "error"])("接受事件 %s", (event) => {
    expect(
      webView2EventSchema.safeParse({ channel: "mamep-transport", v: 1, type: "event", event, payload: {} }).success,
    ).toBe(true);
  });

  it("拒绝未知事件名", () => {
    expect(
      webView2EventSchema.safeParse({ channel: "mamep-transport", v: 1, type: "event", event: "serial", payload: {} })
        .success,
    ).toBe(false);
  });
});

describe("isWebView2TransportMessage", () => {
  it("只识别本桥 channel", () => {
    expect(isWebView2TransportMessage({ channel: "mamep-transport" })).toBe(true);
    expect(isWebView2TransportMessage({ channel: "other" })).toBe(false);
    expect(isWebView2TransportMessage({})).toBe(false);
    expect(isWebView2TransportMessage(null)).toBe(false);
    expect(isWebView2TransportMessage("mamep-transport")).toBe(false);
  });
});

describe("protocol whitelists（与 C# BridgeProtocol / WebViewBridge 同源）", () => {
  it("方法白名单固定", () => {
    expect([...WEBVIEW2_TRANSPORT_METHODS]).toEqual(["openTcp", "write", "close", "setKeepScreenOn"]);
  });

  it("事件白名单固定", () => {
    expect([...WEBVIEW2_TRANSPORT_EVENTS]).toEqual(["data", "closed", "error"]);
  });
});
