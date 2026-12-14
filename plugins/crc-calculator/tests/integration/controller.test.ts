import { beforeEach, describe, expect, it } from "vitest";
import { createPluginTestHarness } from "@mamep2026/test-kit/plugin";
import {
  encodeToolBytes,
  TOOL_LIMITS,
  type ToolValues,
} from "@mamep2026/plugin-api/host";
import {
  activate,
  deactivate,
  calculator,
  handleToolRequest,
  manifest,
} from "../../src/plugin";

const defaults: ToolValues = Object.fromEntries(
  calculator.fields.map((field) => [field.id, field.initial]),
);
const base = { version: 0 as const, toolId: "calculator", sessionId: "test" };
beforeEach(activate);
describe("calculator controller", () => {
  it("preserves a leading Unicode BOM character in text", () => {
    handleToolRequest({
      ...base,
      event: "start",
      source: "text",
      values: { ...defaults, format: "text" },
    });
    handleToolRequest({
      ...base,
      event: "chunk",
      data: encodeToolBytes(new TextEncoder().encode("\uFEFF123456789")),
    });
    // Independent reflected bit loop over EF BB BF 31 ... 39 yields 928B.
    expect(handleToolRequest({ ...base, event: "finish" }).outputs?.hex).toBe(
      "928B",
    );
  });
  it("processes text chunks, returns padded output, and preserves custom parameters", () => {
    handleToolRequest({
      ...base,
      event: "start",
      source: "text",
      values: { ...defaults, format: "text" },
    });
    for (const text of ["1234", "56789"])
      handleToolRequest({
        ...base,
        event: "chunk",
        data: encodeToolBytes(new TextEncoder().encode(text)),
      });
    expect(handleToolRequest({ ...base, event: "finish" }).outputs).toEqual({
      hex: "4B37",
      binary: "0100101100110111",
      base64: "Szc=",
    });
    const custom = handleToolRequest({
      ...base,
      event: "change",
      values: { ...defaults, algorithm: "custom" },
    });
    expect(custom.values).toMatchObject({
      poly: "8005",
      init: "FFFF",
      refin: true,
    });
    expect(custom.details).toBe("x^16 + x^15 + x^2 + 1");
  });
  it("rejects cancelled and replaced jobs", () => {
    handleToolRequest({
      ...base,
      event: "start",
      source: "file",
      values: defaults,
    });
    handleToolRequest({ ...base, event: "cancel" });
    expect(handleToolRequest({ ...base, event: "finish" }).error).toMatchObject(
      {
        "en-US": expect.stringMatching(/no longer/),
        "zh-CN": expect.any(String),
      },
    );
    handleToolRequest({
      ...base,
      event: "start",
      source: "file",
      values: defaults,
    });
    handleToolRequest({
      ...base,
      sessionId: "new",
      event: "start",
      source: "file",
      values: defaults,
    });
    expect(
      handleToolRequest({ ...base, event: "chunk", data: "AA==" }).error,
    ).toMatchObject({
      "en-US": expect.stringMatching(/no longer/),
      "zh-CN": expect.any(String),
    });
    deactivate();
    expect(
      handleToolRequest({ ...base, sessionId: "new", event: "finish" }).error,
    ).toMatchObject({
      "en-US": expect.stringMatching(/no longer/),
      "zh-CN": expect.any(String),
    });
  });
  it("enforces the text limit across chunks and clears a failed accumulator", () => {
    handleToolRequest({
      ...base,
      event: "start",
      source: "text",
      values: defaults,
    });
    const data = encodeToolBytes(new Uint8Array(TOOL_LIMITS.chunkBytes));
    for (
      let count = 0;
      count < TOOL_LIMITS.textBytes / TOOL_LIMITS.chunkBytes;
      count++
    )
      handleToolRequest({ ...base, event: "chunk", data });
    expect(
      handleToolRequest({ ...base, event: "chunk", data: "AA==" }).error,
    ).toMatchObject({
      "en-US": expect.stringMatching(/size limit/),
      "zh-CN": expect.any(String),
    });
    expect(handleToolRequest({ ...base, event: "finish" }).error).toMatchObject(
      {
        "en-US": expect.stringMatching(/no longer/),
        "zh-CN": expect.any(String),
      },
    );
  });
  it("uses registry approval and withdraws contributions on disable and uninstall", async () => {
    const harness = createPluginTestHarness();
    try {
      expect(
        harness.registry.register(manifest, {
          source: "installed",
          runtime: { activate, deactivate, handleToolRequest },
          approvedPermissions: manifest.permissions,
        }).ok,
      ).toBe(true);
      expect(harness.registry.getContributions("tools")).toHaveLength(1);
      expect(
        (
          await harness.registry.invokeTool(manifest.id, {
            ...base,
            event: "change",
            values: defaults,
          })
        ).details,
      ).toContain("x^16");
      await harness.registry.setEnabled(manifest.id, false);
      expect(harness.registry.getContributions("tools")).toEqual([]);
      await expect(
        harness.registry.invokeTool(manifest.id, {
          ...base,
          event: "start",
          values: defaults,
          source: "file",
        }),
      ).rejects.toThrow();
      expect(harness.registry.unregister(manifest.id).ok).toBe(true);
      expect((await harness.persistence.flush()).ok).toBe(true);
      const saved = await harness.store.load();
      if (!saved.ok) throw new Error(saved.error.code);
      expect(saved.value.plugins).toEqual([]);
    } finally {
      await harness.dispose();
    }
  });
  it("accepts exactly 50 MiB and rejects the next byte", () => {
    const data = encodeToolBytes(new Uint8Array(TOOL_LIMITS.chunkBytes));
    handleToolRequest({
      ...base,
      event: "start",
      source: "file",
      values: { ...defaults, algorithm: "crc32" },
    });
    for (
      let count = 0;
      count < TOOL_LIMITS.fileBytes / TOOL_LIMITS.chunkBytes;
      count++
    )
      handleToolRequest({ ...base, event: "chunk", data });
    // Python zlib.crc32(bytes(50 * 1024 * 1024)) independently produces this checksum.
    expect(handleToolRequest({ ...base, event: "finish" }).outputs?.hex).toBe(
      "0E9B9B34",
    );
    handleToolRequest({
      ...base,
      event: "start",
      source: "file",
      values: defaults,
    });
    for (
      let count = 0;
      count < TOOL_LIMITS.fileBytes / TOOL_LIMITS.chunkBytes;
      count++
    )
      handleToolRequest({ ...base, event: "chunk", data });
    expect(
      handleToolRequest({ ...base, event: "chunk", data: "AA==" }).error,
    ).toMatchObject({
      "en-US": expect.stringMatching(/size limit/),
      "zh-CN": expect.any(String),
    });
  }, 30000);
});
