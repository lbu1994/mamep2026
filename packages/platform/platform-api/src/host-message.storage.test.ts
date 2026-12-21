import { extensionResources } from "@mamep2026/plugin-api/host";
import { describe, expect, it } from "vitest";
import {
  HOST_MESSAGE_PROTOCOL_VERSION,
  openTextFileResponseSchema,
  parseHostMessage,
  saveTextFileResponseSchema,
  workspaceLoadResponseSchema,
} from "./host-message";
import { pluginStoreDataResponseSchema } from "./session-payloads";
import { pluginContributionQueryResponseSchema } from "./session-payloads";

describe("host-message save-text-file kind（2026-08-28 通信日志 CSV 导出）", () => {
  it("accepts a valid save-text-file request", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-export",
      kind: "save-text-file",
      payload: {
        suggestedName: "comm-log-rtu-20260828-102030.csv",
        content: "seq,timestamp\r\n1,2026-08-28T10:20:30.123+08:00\r\n",
        mimeType: "text/csv",
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === "request") {
      expect(result.value.kind).toBe("save-text-file");
    }
  });

  it("accepts a save-text-file request without mimeType", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-export-2",
      kind: "save-text-file",
      payload: { suggestedName: "a.csv", content: "x" },
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a save-text-file request with an empty suggestedName", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-export-bad",
      kind: "save-text-file",
      payload: { suggestedName: "", content: "x" },
    });
    expect(result.ok).toBe(false);
  });

  it("validates a saved response via saveTextFileResponseSchema", () => {
    const parsed = saveTextFileResponseSchema.safeParse({
      saved: true,
      filePath: "C:\\logs\\comm-log.csv",
    });
    expect(parsed.success).toBe(true);
  });

  it("validates a cancelled (not saved) response", () => {
    const parsed = saveTextFileResponseSchema.safeParse({
      saved: false,
      filePath: null,
    });
    expect(parsed.success).toBe(true);
  });
});

describe("host-message open-text-file kind（2026-08-29 工作区导入）", () => {
  it("accepts an open-text-file request without payload options", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-open-1",
      kind: "open-text-file",
      payload: {},
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === "request") {
      expect(result.value.kind).toBe("open-text-file");
    }
  });

  it("accepts an open-text-file request with suggestedName", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-open-2",
      kind: "open-text-file",
      payload: { suggestedName: "mamep-workspace.json" },
    });
    expect(result.ok).toBe(true);
  });

  it("strips unknown payload keys (non-strict Zod, consistent with other kinds)", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-open-3",
      kind: "open-text-file",
      payload: { path: "C:\\secret\\workspace.json" },
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === "request") {
      expect(result.value.payload).toEqual({});
    }
  });

  it("validates a content response via openTextFileResponseSchema", () => {
    const parsed = openTextFileResponseSchema.safeParse({
      content: '{"schemaVersion":4}',
    });
    expect(parsed.success).toBe(true);
  });

  it("validates a cancelled (content null) response as non-error", () => {
    const parsed = openTextFileResponseSchema.safeParse({ content: null });
    expect(parsed.success).toBe(true);
  });
});

describe("host-message workspace kinds（Electron 文件持久化）", () => {
  it("accepts a workspace-load request with empty payload", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-ws-load-1",
      kind: "workspace-load",
      payload: {},
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === "request") {
      expect(result.value.kind).toBe("workspace-load");
    }
  });

  it("rejects legacy snapshots and renderer-selected workspace paths", () => {
    const request = {
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "migration-1",
      kind: "workspace-load",
      payload: { legacy: { main: "{broken", backup: null } },
    };
    expect(parseHostMessage(request).ok).toBe(false);
    expect(parseHostMessage({ ...request, payload: { path: "C:\\private.json" } }).ok).toBe(false);
    expect(
      parseHostMessage({
        ...request,
        payload: { legacy: { main: {}, backup: null } },
      }).ok,
    ).toBe(false);
    expect(parseHostMessage({ ...request, protocolVersion: 999 }).ok).toBe(false);
  });

  it("accepts a workspace-save request with serialized JSON content", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-ws-save-1",
      kind: "workspace-save",
      payload: { content: '{"schemaVersion":4}' },
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a workspace-save request without content", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-ws-save-2",
      kind: "workspace-save",
      payload: {},
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a workspace-save request with non-string content", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-ws-save-3",
      kind: "workspace-save",
      payload: { content: 42 },
    });
    expect(result.ok).toBe(false);
  });

  it("accepts a workspace-clear request with empty payload", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-ws-clear-1",
      kind: "workspace-clear",
      payload: {},
    });
    expect(result.ok).toBe(true);
  });

  it("accepts a workspace-create-backup request with empty payload", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-ws-backup-1",
      kind: "workspace-create-backup",
      payload: {},
    });
    expect(result.ok).toBe(true);
  });

  it("validates a content response via workspaceLoadResponseSchema", () => {
    const parsed = workspaceLoadResponseSchema.safeParse({
      content: '{"schemaVersion":4}',
      recoveryInfo: null,
    });
    expect(parsed.success).toBe(true);
  });

  it("validates a recovery-info response via workspaceLoadResponseSchema", () => {
    const parsed = workspaceLoadResponseSchema.safeParse({
      content: '{"schemaVersion":4}',
      recoveryInfo: {
        recovered: true,
        source: "backup",
        recoveredAt: 1000,
        backupTimestamp: 900,
        errorCode: null,
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects a workspaceLoad response without content", () => {
    const parsed = workspaceLoadResponseSchema.safeParse({});
    expect(parsed.success).toBe(false);
  });

  it("rejects a workspaceLoad response with invalid recoveryInfo", () => {
    const parsed = workspaceLoadResponseSchema.safeParse({
      content: '{"schemaVersion":4}',
      recoveryInfo: { recovered: "yes" },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("host-message plugin-store kinds（插件安装入口）", () => {
  const manifestPayload = {
    id: "installed-a",
    name: "Installed A",
    version: "1.0.0",
    apiVersion: "0.0",
    description: "A user-installed plugin",
    platform: { web: true, node: false },
    permissions: ["ui-contribution"],
    contributes: { panels: [] },
  };

  it("accepts a plugin-store-load request with empty payload", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-plugin-load-1",
      kind: "plugin-store-load",
      payload: {},
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === "request") {
      expect(result.value.kind).toBe("plugin-store-load");
    }
  });

  it("accepts a plugin-store-save request with store data payload", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-plugin-save-1",
      kind: "plugin-store-save",
      payload: {
        data: {
          schemaVersion: 0,
          plugins: [
            {
              manifest: manifestPayload,
              enabled: true,
              resources: extensionResources("export const manifest = {};"),
              executionMode: "same-process",
            },
          ],
        },
      },
    });
    expect(result.ok).toBe(true);
  });

  it("preserves execution requirements and versioned approval across the store bridge", () => {
    const data = {
      schemaVersion: 0,
      plugins: [
        {
          manifest: {
            ...manifestPayload,
            requiredCapabilities: [],
            executionRequirements: {
              version: 0,
              requiredExecution: "same-process",
              reason: "Registers a codec.",
            },
          },
          enabled: true,
          resources: extensionResources("source"),
          integrity: {
            algorithm: "SHA-256",
            encoding: "utf-8",
            digest: "b".repeat(64),
          },
          executionMode: "same-process",
          approval: {
            version: 0,
            contentDigest: "a".repeat(64),
            permissions: [],
          },
        },
      ],
    };
    expect(pluginStoreDataResponseSchema.parse(data)).toEqual(data);
    const request = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "declared-execution",
      kind: "plugin-store-save",
      payload: { data },
    });
    expect(request).toMatchObject({ ok: true, value: { payload: { data } } });
    expect(
      pluginStoreDataResponseSchema.safeParse({
        ...data,
        plugins: [
          {
            ...data.plugins[0],
            manifest: {
              ...manifestPayload,
              executionRequirements: {
                version: 2,
                requiredExecution: "same-process",
              },
            },
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects a plugin-store-save request without data", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-plugin-save-2",
      kind: "plugin-store-save",
      payload: {},
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a plugin-store-save request with invalid manifest", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-plugin-save-3",
      kind: "plugin-store-save",
      payload: {
        data: {
          schemaVersion: 0,
          plugins: [{ manifest: { id: "x" }, enabled: true }],
        },
      },
    });
    expect(result.ok).toBe(false);
  });

  it("validates a plugin store data response via pluginStoreDataResponseSchema", () => {
    const parsed = pluginStoreDataResponseSchema.safeParse({
      schemaVersion: 0,
      plugins: [{ manifest: manifestPayload, enabled: false }],
    });
    expect(parsed.success).toBe(true);
    // v3 遗留字段不再被接受（schemaVersion 已升 4）。
    expect(
      pluginStoreDataResponseSchema.safeParse({
        schemaVersion: 3,
        plugins: [],
      }).success,
    ).toBe(false);
  });
});

describe("host-message plugin runtime kinds", () => {
  it("accepts plugin-runtime-load / plugin-runtime-unload / plugin-rpc / plugin-contribution-query requests", () => {
    const cases: Array<{
      kind: string;
      payload: Record<string, unknown>;
    }> = [
      { kind: "plugin-runtime-load", payload: { pluginId: "demo" } },
      { kind: "plugin-runtime-unload", payload: { pluginId: "demo" } },
      {
        kind: "plugin-rpc",
        payload: { pluginId: "demo", method: "ping", args: [1, "x"] },
      },
      { kind: "plugin-contribution-query", payload: {} },
      { kind: "plugin-contribution-query", payload: { pointId: "panels" } },
    ];
    for (const c of cases) {
      const result = parseHostMessage({
        protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
        type: "request",
        messageId: "req-plugin-runtime",
        kind: c.kind,
        payload: c.payload,
      });
      expect(result.ok).toBe(true);
    }
  });

  it("rejects plugin-rpc without method", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "req-plugin-rpc-bad",
      kind: "plugin-rpc",
      payload: { pluginId: "demo" },
    });
    expect(result.ok).toBe(false);
  });

  it("accepts a plugin-event event payload", () => {
    const result = parseHostMessage({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "event",
      messageId: "evt-plugin",
      kind: "plugin-event",
      payload: { event: { pluginId: "demo", name: "sample", payload: 42 } },
    });
    expect(result.ok).toBe(true);
  });

  it("validates plugin contribution query response via pluginContributionQueryResponseSchema", () => {
    const parsed = pluginContributionQueryResponseSchema.safeParse({
      points: [{ pluginId: "demo", pointId: "panels", payload: { id: "p" } }],
    });
    expect(parsed.success).toBe(true);
  });
});

describe("workspace recovery request boundary", () => {
  it.each(["restore", "export"])("accepts the fixed %s action", (action) => {
    expect(
      parseHostMessage({
        protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
        type: "request",
        messageId: "recovery",
        kind: "workspace-recovery",
        payload: { action },
      }).ok,
    ).toBe(true);
  });
  it.each([{ action: "delete" }, { action: "restore", path: "C:/other.json" }, {}])(
    "rejects arbitrary operations and file paths",
    (payload) => {
      expect(
        parseHostMessage({
          protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
          type: "request",
          messageId: "recovery",
          kind: "workspace-recovery",
          payload,
        }).ok,
      ).toBe(false);
    },
  );
  it("rejects malformed recovery summaries", () => {
    expect(
      workspaceLoadResponseSchema.safeParse({
        content: "{}",
        recoveryInfo: {
          recovered: true,
          source: "fresh",
          recoveredAt: 1,
          backupTimestamp: null,
          errorCode: null,
          pending: true,
          preview: {
            name: "Backup",
            sheets: -1,
            rows: 1,
            connections: 0,
            schemaVersion: 10,
          },
        },
      }).success,
    ).toBe(false);
  });
});

describe("Register CSV file messages", () => {
  it("accepts only the CSV format hint and returns a base name without a path", () => {
    const request = {
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "request",
      messageId: "csv",
      kind: "open-text-file",
    };
    expect(parseHostMessage({ ...request, payload: { format: "csv" } }).ok).toBe(true);
    expect(parseHostMessage({ ...request, payload: { format: "xlsx" } }).ok).toBe(false);
    const response = { content: "Name,Data", fileName: "Meter.csv" };
    expect(openTextFileResponseSchema.parse(response)).toEqual(response);
    for (const fileName of ["C:\\test.csv", "../test.csv", "test\0.csv"]) {
      expect(openTextFileResponseSchema.safeParse({ ...response, fileName }).success).toBe(false);
    }
  });
});
