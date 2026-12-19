/**
 * 跨边界消息协议校验测试。
 */
import { describe, expect, it } from "vitest";
import {
  HOST_MESSAGE_PROTOCOL_VERSION,
  MAMEP_IPC_EVENT_CHANNEL,
  MAMEP_IPC_INVOKE_CHANNEL,
  fromErrorPayload,
  parseHostMessage,
  parseHostPluginResult,
  toErrorPayload,
} from "./host-message";
import { createMamepError, ok } from "@mamep2026/domain";

describe("host-message protocol v2", () => {
  it("validates canonical binary save requests without changing text saves", () => {
    const request = {
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "binary",
      kind: "save-text-file",
      payload: {
        suggestedName: "capture.bin",
        content: "AP+A",
        encoding: "base64",
      },
    };
    expect(parseHostMessage(request).ok).toBe(true);
    expect(
      parseHostMessage({
        ...request,
        payload: { ...request.payload, content: "AB==" },
      }).ok,
    ).toBe(false);
    expect(
      parseHostMessage({
        ...request,
        payload: {
          suggestedName: "capture.txt",
          content: "Text remains UTF-8.",
        },
      }).ok,
    ).toBe(true);
  });
  it("validates host plugin snapshot events and response payloads", () => {
    const snapshot = {
      schemaVersion: 0,
      revision: 2,
      plugins: [],
      error: null,
    };
    const event = {
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "event",
      messageId: "state-2",
      kind: "plugin-host-state",
      payload: snapshot,
    };
    expect(parseHostMessage(event).ok).toBe(true);
    expect(parseHostMessage({ ...event, payload: { ...snapshot, schemaVersion: 2 } }).ok).toBe(
      false,
    );
    expect(parseHostPluginResult(ok(snapshot))).toEqual(ok(snapshot));
    expect(parseHostPluginResult(ok({ ...snapshot, revision: "2" })).ok).toBe(false);
    expect(parseHostPluginResult(ok(null)).ok).toBe(false);
  });
  it("accepts a valid get-capabilities request", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-1",
      kind: "get-capabilities",
      payload: {},
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.type).toBe("request");
      expect(result.value.kind).toBe("get-capabilities");
    }
  });

  it("accepts a valid copy-text request with string payload", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-2",
      kind: "copy-text-to-clipboard",
      payload: { text: "hello" },
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === "request") {
      expect(result.value.payload).toEqual({ text: "hello" });
    }
  });

  it("accepts a dev debug probe request", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-debug",
      kind: "debug:get-state",
      payload: {},
    });
    expect(result.ok).toBe(true);
  });

  it("rejects unknown request kind", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-3",
      kind: "execute-arbitrary-command",
      payload: {},
    });
    expect(result.ok).toBe(false);
  });

  it("rejects wrong protocol version", () => {
    const result = parseHostMessage({
      protocolVersion: 99,
      type: "request",
      messageId: "req-4",
      kind: "get-capabilities",
      payload: {},
    });
    expect(result.ok).toBe(false);
  });

  it("rejects request with missing payload field", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-5",
      kind: "copy-text-to-clipboard",
      payload: {},
    });
    expect(result.ok).toBe(false);
  });

  it("accepts a valid connection-state event", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "event",
      messageId: "evt-1",
      kind: "connection-state",
      payload: { state: "disconnected" },
    });
    expect(result.ok).toBe(true);
  });

  it("accepts a valid get-color-theme request (VSCode skeleton)", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-theme",
      kind: "get-color-theme",
      payload: {},
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === "request") {
      expect(result.value.kind).toBe("get-color-theme");
    }
  });

  it("accepts a valid color-theme-changed event", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "event",
      messageId: "evt-theme",
      kind: "color-theme-changed",
      payload: { theme: "dark" },
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a color-theme-changed event with unknown theme", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "event",
      messageId: "evt-theme-2",
      kind: "color-theme-changed",
      payload: { theme: "high-contrast" },
    });
    expect(result.ok).toBe(false);
  });

  it("rejects an event with unknown state", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "event",
      messageId: "evt-2",
      kind: "connection-state",
      payload: { state: "not-a-state" },
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a message with unknown top-level type", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "ping",
      messageId: "x",
      kind: "get-capabilities",
      payload: {},
    });
    expect(result.ok).toBe(false);
  });

  it("round-trips a structured error projection", () => {
    const error = createMamepError({
      code: "SKELETON_NOT_IMPLEMENTED",
      category: "capability",
      userMessageKey: "errors.skeletonNotImplemented",
      technicalMessage: "not implemented yet",
    });
    const restored = fromErrorPayload(toErrorPayload(error));
    expect(restored.code).toBe("SKELETON_NOT_IMPLEMENTED");
    expect(restored.category).toBe("capability");
    expect(restored.userMessageKey).toBe("errors.skeletonNotImplemented");
  });

  it("exposes distinct invoke/event channels", () => {
    expect(MAMEP_IPC_INVOKE_CHANNEL).not.toBe(MAMEP_IPC_EVENT_CHANNEL);
  });
});
