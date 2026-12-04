import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { createNodePluginRemoteRuntime } from "@mamep2026/platform-node";
import {
  createUnavailableCommunicationApi,
  createUnavailableSyncRegistries,
  encodeToolBytes,
} from "@mamep2026/plugin-api";
import { calculator } from "../../src/plugin";

it("loads the real bundled entry in an isolated worker and processes binary chunks", async () => {
  const bundle = await build({
    entryPoints: [
      fileURLToPath(new URL("../../src/plugin.ts", import.meta.url)),
    ],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2020",
  });
  const source = bundle.outputFiles[0]?.text;
  if (source === undefined) throw new Error("Missing bundle");
  const runtime = createNodePluginRemoteRuntime(
    source,
    createUnavailableCommunicationApi,
  );
  try {
    expect((await runtime.load()).ok).toBe(true);
    await runtime.activate({
      pluginId: "crc-calculator",
      communication: createUnavailableCommunicationApi(),
      registries: createUnavailableSyncRegistries(),
    });
    const invoke = runtime.handleToolRequest?.bind(runtime);
    if (invoke === undefined) throw new Error("Missing tool bridge");
    const base = {
      version: 1 as const,
      toolId: "calculator",
      sessionId: "worker-test",
    };
    const values = Object.fromEntries(
      calculator.fields.map((field) => [field.id, field.initial]),
    );
    await invoke({ ...base, event: "start", source: "file", values });
    await invoke({
      ...base,
      event: "chunk",
      data: encodeToolBytes(new TextEncoder().encode("123456789")),
    });
    expect((await invoke({ ...base, event: "finish" })).outputs?.hex).toBe(
      "4B37",
    );
    await runtime.deactivate?.();
    await expect(invoke({ ...base, event: "finish" })).rejects.toThrow();
  } finally {
    await runtime.dispose();
  }
});
