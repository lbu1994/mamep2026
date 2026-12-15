import type { Fields } from "../../src/model";
import { beforeEach, describe, expect, it } from "vitest";
import { createPluginTestHarness } from "@mamep2026/test-kit/plugin";
import { encodeToolBytes, TOOL_LIMITS } from "@mamep2026/plugin-api/host";
import {
  activate,
  deactivate,
  calculator,
  processAction,
  manifest,
} from "../../src/plugin";

const defaults: Fields = Object.fromEntries(
  calculator.fields.map((field) => [field.id, field.initial]),
);
const base = { version: 0 as const, viewId: "calculator", sessionId: "test" };
beforeEach(activate);
describe("calculator controller", () => {
  it("preserves a leading Unicode BOM character in text", () => {
    processAction({
      ...base,
      event: "start",
      source: "text",
      values: { ...defaults, format: "text" },
    });
    processAction({
      ...base,
      event: "chunk",
      data: encodeToolBytes(new TextEncoder().encode("\uFEFF123456789")),
    });
    // Independent reflected bit loop over EF BB BF 31 ... 39 yields 928B.
    expect(processAction({ ...base, event: "finish" }).outputs?.hex).toBe(
      "928B",
    );
  });
  it("processes text chunks, returns padded output, and preserves custom parameters", () => {
    processAction({
      ...base,
      event: "start",
      source: "text",
      values: { ...defaults, format: "text" },
    });
    for (const text of ["1234", "56789"])
      processAction({
        ...base,
        event: "chunk",
        data: encodeToolBytes(new TextEncoder().encode(text)),
      });
    expect(processAction({ ...base, event: "finish" }).outputs).toEqual({
      hex: "4B37",
      binary: "0100101100110111",
      base64: "Szc=",
    });
    const custom = processAction({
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
    processAction({
      ...base,
      event: "start",
      source: "file",
      values: defaults,
    });
    processAction({ ...base, event: "cancel" });
    expect(processAction({ ...base, event: "finish" }).error).toMatchObject({
      "en-US": expect.stringMatching(/no longer/),
      "zh-CN": expect.any(String),
    });
    processAction({
      ...base,
      event: "start",
      source: "file",
      values: defaults,
    });
    processAction({
      ...base,
      sessionId: "new",
      event: "start",
      source: "file",
      values: defaults,
    });
    expect(
      processAction({ ...base, event: "chunk", data: "AA==" }).error,
    ).toMatchObject({
      "en-US": expect.stringMatching(/no longer/),
      "zh-CN": expect.any(String),
    });
    deactivate();
    expect(
      processAction({ ...base, sessionId: "new", event: "finish" }).error,
    ).toMatchObject({
      "en-US": expect.stringMatching(/no longer/),
      "zh-CN": expect.any(String),
    });
  });
  it("enforces the text limit across chunks and clears a failed accumulator", () => {
    processAction({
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
      processAction({ ...base, event: "chunk", data });
    expect(
      processAction({ ...base, event: "chunk", data: "AA==" }).error,
    ).toMatchObject({
      "en-US": expect.stringMatching(/size limit/),
      "zh-CN": expect.any(String),
    });
    expect(processAction({ ...base, event: "finish" }).error).toMatchObject({
      "en-US": expect.stringMatching(/no longer/),
      "zh-CN": expect.any(String),
    });
  });
  it("uses registry approval and withdraws contributions on disable and uninstall", async () => {
    const harness = createPluginTestHarness();
    try {
      expect(
        harness.registry.register(manifest, {
          source: "installed",
          runtime: { activate, deactivate },
          approvedPermissions: manifest.permissions,
        }).ok,
      ).toBe(true);
      expect(harness.registry.getContributions("pages")).toHaveLength(1);
      expect(
        processAction({
          ...base,
          event: "change",
          values: defaults,
        }).details,
      ).toContain("x^16");
      await harness.registry.setEnabled(manifest.id, false);
      expect(harness.registry.getContributions("pages")).toEqual([]);
      expect(harness.registry.pageAccess(manifest.id)).toBeNull();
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
    processAction({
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
      processAction({ ...base, event: "chunk", data });
    // Python zlib.crc32(bytes(50 * 1024 * 1024)) independently produces this checksum.
    expect(processAction({ ...base, event: "finish" }).outputs?.hex).toBe(
      "0E9B9B34",
    );
    processAction({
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
      processAction({ ...base, event: "chunk", data });
    expect(
      processAction({ ...base, event: "chunk", data: "AA==" }).error,
    ).toMatchObject({
      "en-US": expect.stringMatching(/size limit/),
      "zh-CN": expect.any(String),
    });
  }, 30000);
});
