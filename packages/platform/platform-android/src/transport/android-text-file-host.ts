import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";
import type {
  OpenTextFileResponse,
  SaveTextFileResponse,
} from "@mamep2026/platform-api";
import {
  ANDROID_FILE_BRIDGE_VERSION,
  androidOpenTextFileParamsSchema,
  androidOpenTextFileResultSchema,
  androidSaveTextFileParamsSchema,
  androidSaveTextFileResultSchema,
  type AndroidFileBridge,
} from "../bridge/file-bridge-contract";
import { toNativeBridgeError } from "../bridge/error-mapping";

/** Validates the SAF bridge without exposing paths, URIs or native file handles. */
export class AndroidTextFileHost {
  private busy = false;
  private disposed = false;
  private readonly bridge: AndroidFileBridge;

  constructor(bridge: AndroidFileBridge) {
    this.bridge = bridge;
  }

  async openTextFile(
    options: { suggestedName?: string } = {},
  ): Promise<Result<OpenTextFileResponse>> {
    return this.run("open", async () => {
      const request = androidOpenTextFileParamsSchema.safeParse({
        ...options,
        version: ANDROID_FILE_BRIDGE_VERSION,
      });
      if (!request.success) return fileFailure("open", "FILE_REQUEST_INVALID");
      const response = androidOpenTextFileResultSchema.safeParse(
        await this.bridge.openTextFile(request.data),
      );
      if (!response.success)
        return fileFailure("open", "FILE_RESPONSE_INVALID");
      return ok({ content: response.data.content });
    });
  }

  async saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>> {
    return this.run("save", async () => {
      const request = androidSaveTextFileParamsSchema.safeParse({
        ...options,
        version: ANDROID_FILE_BRIDGE_VERSION,
        mimeType: (options.mimeType ?? "text/plain")
          .split(";")[0]
          ?.trim()
          .toLowerCase(),
      });
      if (!request.success) return fileFailure("save", "FILE_REQUEST_INVALID");
      const response = androidSaveTextFileResultSchema.safeParse(
        await this.bridge.saveTextFile(request.data),
      );
      if (!response.success)
        return fileFailure("save", "FILE_RESPONSE_INVALID");
      return ok({ saved: response.data.saved, filePath: null });
    });
  }

  /** Reject new calls and discard results delivered after the host is released. */
  dispose(): void {
    this.disposed = true;
  }

  private async run<T>(
    operation: "open" | "save",
    action: () => Promise<Result<T>>,
  ): Promise<Result<T>> {
    if (this.disposed) return fileFailure(operation, "FILE_HOST_CLOSED");
    if (this.busy) return fileFailure(operation, "FILE_BUSY");
    this.busy = true;
    try {
      const result = await action();
      return this.disposed
        ? fileFailure(operation, "FILE_HOST_CLOSED")
        : result;
    } catch (cause: unknown) {
      if (this.disposed) return fileFailure(operation, "FILE_HOST_CLOSED");
      const error = toNativeBridgeError(cause);
      // Do not copy provider messages: they can contain file names or document URIs.
      return fileFailure(operation, error.code);
    } finally {
      this.busy = false;
    }
  }
}

function fileFailure(
  operation: "open" | "save",
  nativeCode: string,
): Result<never> {
  if (
    ["UNIMPLEMENTED", "UNAVAILABLE", "PLUGIN_UNAVAILABLE"].includes(nativeCode)
  ) {
    nativeCode = "FILE_PICKER_UNAVAILABLE";
  }
  const knownCodes = [
    "FILE_REQUEST_INVALID",
    "FILE_RESPONSE_INVALID",
    "FILE_TOO_LARGE",
    "FILE_ENCODING_INVALID",
    "FILE_PERMISSION_DENIED",
    "FILE_PICKER_UNAVAILABLE",
    "FILE_BUSY",
    "FILE_HOST_CLOSED",
    "FILE_IO_FAILED",
  ];
  const code = knownCodes.includes(nativeCode) ? nativeCode : "FILE_IO_FAILED";
  const category =
    code === "FILE_PERMISSION_DENIED"
      ? "permission"
      : code === "FILE_PICKER_UNAVAILABLE"
        ? "capability"
        : code === "FILE_HOST_CLOSED"
          ? "cancellation"
          : [
                "FILE_REQUEST_INVALID",
                "FILE_RESPONSE_INVALID",
                "FILE_TOO_LARGE",
                "FILE_ENCODING_INVALID",
              ].includes(code)
            ? "validation"
            : "persistence";
  return fail(
    createMamepError({
      code,
      category,
      retryable: category === "permission" || category === "persistence",
      userMessageKey:
        operation === "open" ? "workspace.importFailed" : "panel.exportFailed",
      technicalMessage: `Android file ${operation} failed (${code})`,
    }),
  );
}
