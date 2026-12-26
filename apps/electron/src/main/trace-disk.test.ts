import { it, expect } from "vitest";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TraceDisk } from "@mamep2026/platform-node";
import { traceReply } from "@mamep2026/platform-api";
import { handleInvoke } from "./ipc";
import { request, makeDeps } from "./ipc.test-utils";

it("routes validated trace messages through the main window to a host-owned folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "trace-ipc-"));
  const disk = new TraceDisk(async () => root);
  const deps = makeDeps({ traceDisk: disk });
  const send = async (payload: Record<string, unknown>, isSenderMainWindow = true) =>
    handleInvoke(request("trace-disk", { version: 1, key: "archive", ...payload }), {
      isSenderMainWindow,
      deps,
    });
  const open = {
    op: "open",
    label: "Capture",
    reuse: false,
    cycle: false,
    format: "mtrace",
    taskBytes: 4096,
    globalBytes: 8192,
    freeBytes: 1,
  };
  try {
    expect(await send(open, false)).toMatchObject({
      type: "error",
      payload: { code: "HOST_MESSAGE_SENDER_REJECTED" },
    });
    expect(await send({ ...open, path: "outside" })).toMatchObject({
      type: "error",
      payload: { code: "HOST_MESSAGE_INVALID" },
    });
    expect(await readdir(root)).toEqual([]);
    expect(await send(open)).toMatchObject({ ok: true, payload: { state: "written" } });
    const response = await send({
      op: "append",
      seq: 1,
      segment: 1,
      parts: [{ suffix: "mtrace", text: "sample" }],
    });
    if (response.type !== "response" || !response.ok) throw Error("Append failed");
    expect(traceReply.parse(response.payload)).toMatchObject({ bytes: 6, state: "written" });
    expect(await send({ op: "close" })).toMatchObject({ ok: true });
    const folder = (await readdir(root))[0];
    if (!folder) throw Error("Missing task folder");
    expect(await readFile(join(root, folder, "Trace_000001.mtrace"), "utf8")).toBe("sample");
  } finally {
    await disk.dispose();
    await rm(root, { force: true, recursive: true });
  }
});
