import { describe, expect, it } from "vitest";
import { PluginRegistry } from "./registry";
import { PLUGIN_API_VERSION } from "./manifest";
import {
  encodeToolBytes,
  decodeToolBytes,
  toolsContributionSchema,
  toolRequestSchema,
  toolReplySchema,
  type ToolDefinition,
  type ToolReply,
} from "./tools";

const tool: ToolDefinition = {
  version: 1,
  id: "echo",
  title: { "en-US": "Echo" },
  fields: [
    {
      id: "format",
      title: { "en-US": "Format" },
      type: "text",
      initial: "text",
    },
  ],
  input: {
    title: { "en-US": "Input" },
    formatField: "format",
    fileValue: "file",
  },
  outputs: [],
};
const manifest = {
  id: "echo",
  name: "Echo",
  description: "Test tool",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  platform: { web: true, node: false },
  permissions: ["ui-contribution", "file-read"],
  contributes: { tools: [tool] },
};
describe("tool contracts", () => {
  it("validates optional file resource declarations without requiring them on older tools", () => {
    const device = {
      ...tool,
      mode: "device",
      device: { resourceField: "resource", addressField: "address" },
      fields: [
        {
          id: "resource",
          title: tool.title,
          type: "select",
          initial: "data",
          options: [
            { value: "data", title: tool.title },
            { value: "package", title: tool.title },
          ],
        },
        { id: "address", title: tool.title, type: "text", initial: "1" },
      ],
      input: { ...tool.input, formatField: "resource" },
    };
    expect(toolsContributionSchema.safeParse([device]).success).toBe(true);
    for (const fileResources of [[], ["package"], ["data", "package"]])
      expect(
        toolsContributionSchema.safeParse([
          { ...device, device: { ...device.device, fileResources } },
        ]).success,
      ).toBe(true);
    for (const fileResources of [["unknown"], ["package", "package"], [true]])
      expect(
        toolsContributionSchema.safeParse([
          { ...device, device: { ...device.device, fileResources } },
        ]).success,
      ).toBe(false);
  });
  it("rejects unsafe export names and malformed binary data", () => {
    const artifact = {
      name: "data.bin",
      mimeType: "application/octet-stream",
      size: 3,
      data: "AP+A",
    };
    expect(toolReplySchema.safeParse({ artifact }).success).toBe(true);
    for (const name of [
      "../data.bin",
      "..",
      "dir\\data.bin",
      "bad\u0000name",
    ]) {
      expect(
        toolReplySchema.safeParse({ artifact: { ...artifact, name } }).success,
      ).toBe(false);
    }
    expect(
      toolReplySchema.safeParse({ artifact: { ...artifact, data: "AB==" } })
        .success,
    ).toBe(false);
    expect(
      toolsContributionSchema.safeParse([{ ...tool, mode: "device" }]).success,
    ).toBe(false);
  });
  it("rejects duplicate IDs, unknown rendering instructions and oversized messages", () => {
    expect(toolsContributionSchema.safeParse([tool]).success).toBe(true);
    expect(toolsContributionSchema.safeParse([tool, tool]).success).toBe(false);
    expect(
      toolsContributionSchema.safeParse([
        {
          ...tool,
          fields: [{ ...tool.fields[0], type: "boolean", initial: "text" }],
        },
      ]).success,
    ).toBe(false);
    expect(
      toolsContributionSchema.safeParse([
        {
          ...tool,
          outputs: [
            { id: "out", title: tool.title },
            { id: "out", title: tool.title },
          ],
        },
      ]).success,
    ).toBe(false);
    expect(
      toolsContributionSchema.safeParse([{ ...tool, html: "<script>" }])
        .success,
    ).toBe(false);
    expect(
      toolRequestSchema.safeParse({
        version: 1,
        toolId: "echo",
        sessionId: "x",
        event: "chunk",
        data: "A".repeat(43693),
      }).success,
    ).toBe(false);
  });
  it("round-trips every byte and rejects noncanonical padding", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    expect(
      Buffer.from(decodeToolBytes(encodeToolBytes(bytes))).equals(
        Buffer.from(bytes),
      ),
    ).toBe(true);
    for (const invalid of ["AB==", "AA=", "A==="])
      expect(() => decodeToolBytes(invalid)).toThrow();
  });
  it("decodes large Base64 without a recursive regular expression", () => {
    const bytes = new Uint8Array(1024 * 1024);
    expect(
      Buffer.from(decodeToolBytes(encodeToolBytes(bytes))).equals(
        Buffer.from(bytes),
      ),
    ).toBe(true);
  });
  it("requires approved UI and file permissions", async () => {
    const registry = new PluginRegistry();
    registry.register(manifest, {
      runtime: { activate() {}, handleToolRequest: () => ({}) },
      approvedPermissions: ["ui-contribution"],
    });
    try {
      expect(registry.canUseToolFiles("echo")).toBe(false);
      await expect(
        registry.invokeTool("echo", {
          version: 1,
          toolId: "echo",
          sessionId: "a",
          event: "start",
          source: "file",
        }),
      ).rejects.toThrow(/authorized/);
      await expect(
        registry.invokeTool("echo", {
          version: 1,
          toolId: "missing",
          sessionId: "a",
          event: "change",
        }),
      ).rejects.toThrow();
    } finally {
      await registry.dispose();
    }
  });
  it("rejects an old reply after disable", async () => {
    let finish: (reply: ToolReply) => void = () => {};
    const registry = new PluginRegistry();
    registry.register(manifest, {
      runtime: {
        activate() {},
        handleToolRequest: () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      },
      approvedPermissions: ["ui-contribution"],
    });
    const pending = registry.invokeTool("echo", {
      version: 1,
      toolId: "echo",
      sessionId: "a",
      event: "change",
    });
    await Promise.resolve();
    await registry.setEnabled("echo", false);
    finish({ outputs: { result: "stale" } });
    await expect(pending).rejects.toThrow(/revoked/);
    await registry.dispose();
  });
});
