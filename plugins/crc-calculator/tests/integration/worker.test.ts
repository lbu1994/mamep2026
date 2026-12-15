import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { Worker } from "node:worker_threads";
import type { Action, ViewUpdate } from "../../src/model";
import { encodeToolBytes } from "@mamep2026/plugin-api/host";
import { calculator } from "../../src/plugin";

it("loads the real bundled entry in an isolated worker and processes binary chunks", async () => {
  const bundle = await build({
    entryPoints: [
      fileURLToPath(new URL("../../src/plugin.ts", import.meta.url)),
    ],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "neutral",
    target: "es2020",
  });
  const source = bundle.outputFiles[0]?.text;
  if (source === undefined) throw new Error("Missing bundle");
  const worker = new Worker(
    source +
      '\nconst {parentPort}=require("node:worker_threads");module.exports.activate();parentPort.on("message",request=>{try{if(request==="stop"){module.exports.deactivate();parentPort.postMessage(true)}else parentPort.postMessage(module.exports.processAction(request))}catch(cause){parentPort.postMessage(String(cause))}})',
    { eval: true },
  );
  const invoke = (request: Action | "stop") =>
    new Promise<ViewUpdate>((resolve, reject) => {
      worker.once("message", (response) =>
        typeof response === "string"
          ? reject(new Error(response))
          : resolve(response),
      );
      worker.postMessage(request);
    });
  try {
    const base = {
      version: 0 as const,
      viewId: "calculator",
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
    await invoke("stop");
    expect((await invoke({ ...base, event: "finish" })).error).toMatchObject({
      "en-US": expect.stringMatching(/no longer/),
    });
  } finally {
    await worker.terminate();
  }
});
