// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from "vitest";
import { openBrowserBinaryFile } from "./binary-file";
import { TOOL_LIMITS } from "@mamep2026/plugin-api/host";
const originalArrayBuffer = Object.getOwnPropertyDescriptor(
  Blob.prototype,
  "arrayBuffer",
);
beforeEach(() => {
  // jsdom exposes FileReader but does not implement Blob.arrayBuffer.
  Object.defineProperty(Blob.prototype, "arrayBuffer", {
    configurable: true,
    value(this: Blob): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          reader.result instanceof ArrayBuffer
            ? resolve(reader.result)
            : reject(new Error("Expected binary data."));
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    },
  });
});
afterEach(() => {
  if (originalArrayBuffer === undefined)
    Reflect.deleteProperty(Blob.prototype, "arrayBuffer");
  else
    Object.defineProperty(Blob.prototype, "arrayBuffer", originalArrayBuffer);
});
it("keeps binary bytes, bounds reads and releases the selected file", async () => {
  const file = new File([new Uint8Array([0, 255, 128, 1])], "input.bin");
  const controller = new AbortController();
  const source = await openBrowserBinaryFile(controller.signal, file);
  if (source === null) throw new Error("File missing");
  expect([...(await source.read(1, 2))]).toEqual([255, 128]);
  await expect(source.read(0, TOOL_LIMITS.chunkBytes + 1)).rejects.toThrow();
  await expect(source.read(3, 2)).rejects.toThrow();
  controller.abort();
  await expect(source.read(0, 1)).rejects.toThrow(/closed/);
});
it("rejects oversize files before reading and removes cancelled picker elements", async () => {
  const huge = new File([], "large.bin");
  Object.defineProperty(huge, "size", { value: TOOL_LIMITS.fileBytes + 1 });
  await expect(
    openBrowserBinaryFile(new AbortController().signal, huge),
  ).rejects.toThrow(/50 MiB/);
  const controller = new AbortController();
  const pending = openBrowserBinaryFile(controller.signal);
  expect(document.querySelector('input[type="file"]')).not.toBeNull();
  controller.abort();
  await expect(pending).rejects.toThrow(/cancelled/);
  expect(document.querySelector('input[type="file"]')).toBeNull();
});
