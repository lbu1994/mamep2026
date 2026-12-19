import type { BinaryFileSource } from "@mamep2026/platform-api";
import { TOOL_LIMITS } from "@mamep2026/plugin-api/host";

/** Use Chromium's user-driven file chooser in the browser and shared Webviews. */
export async function openBrowserBinaryFile(
  signal: AbortSignal,
  droppedFile?: File,
): Promise<BinaryFileSource | null> {
  if (signal.aborted) throw new Error("File selection was cancelled.");
  const file =
    droppedFile ??
    (await new Promise<File | null>((resolve, reject) => {
      const input = document.createElement("input");
      input.type = "file";
      input.hidden = true;
      input.setAttribute("data-testid", "plugin-tool-file-input");
      const cleanup = () => {
        input.remove();
        signal.removeEventListener("abort", abort);
      };
      const abort = () => {
        cleanup();
        reject(new Error("File selection was cancelled."));
      };
      input.addEventListener(
        "change",
        () => {
          const selected = input.files?.[0] ?? null;
          cleanup();
          resolve(selected);
        },
        { once: true },
      );
      input.addEventListener(
        "cancel",
        () => {
          cleanup();
          resolve(null);
        },
        { once: true },
      );
      signal.addEventListener("abort", abort, { once: true });
      document.body.append(input);
      input.click();
    }));
  if (file === null) return null;
  if (!(file instanceof File) || file.size > TOOL_LIMITS.fileBytes)
    throw new Error("Select a file no larger than 50 MiB.");
  let closed = false;
  let retained: File | null = file;
  const close = () => {
    closed = true;
    retained = null;
    signal.removeEventListener("abort", close);
  };
  signal.addEventListener("abort", close, { once: true });
  if (signal.aborted) close();
  return {
    name: file.name,
    size: file.size,
    async read(offset, length) {
      if (closed || retained === null) throw new Error("File is closed.");
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !Number.isSafeInteger(length) ||
        length < 0 ||
        length > TOOL_LIMITS.chunkBytes ||
        offset + length > retained.size
      )
        throw new Error("Invalid file read range.");
      const buffer = await retained
        .slice(offset, offset + length)
        .arrayBuffer();
      if (closed) throw new Error("File is closed.");
      return new Uint8Array(buffer);
    },
    close,
  };
}
