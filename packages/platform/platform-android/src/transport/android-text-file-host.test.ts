import { describe, expect, it, vi } from "vitest";
import { AndroidTextFileHost } from "./android-text-file-host";
import {
  ANDROID_TEXT_FILE_MAX_BYTES,
  androidOpenTextFileParamsSchema,
  androidSaveTextFileParamsSchema,
  type AndroidFileBridge,
} from "../bridge/file-bridge-contract";

function fixture() {
  const bridge = {
    openTextFile: vi.fn<AndroidFileBridge["openTextFile"]>(async () => ({
      version: 0,
      content: "工作区 😀",
    })),
    saveTextFile: vi.fn<AndroidFileBridge["saveTextFile"]>(async () => ({
      version: 0,
      saved: true,
      filePath: null,
    })),
  };
  return { bridge, host: new AndroidTextFileHost(bridge) };
}

describe("Android SAF text-file host", () => {
  it("exports binary bytes only with explicit Base64 encoding", async () => {
    const { host, bridge } = fixture();
    const options = {
      suggestedName: "capture.bin",
      content: "AP+A",
      encoding: "base64" as const,
      mimeType: "application/octet-stream",
    };
    expect(await host.saveTextFile(options)).toMatchObject({
      ok: true,
      value: { saved: true },
    });
    expect(bridge.saveTextFile).toHaveBeenCalledWith({
      version: 0,
      ...options,
    });
    expect(
      await host.saveTextFile({ ...options, content: "%%%" }),
    ).toMatchObject({ ok: false });
    expect(bridge.saveTextFile).toHaveBeenCalledTimes(1);
  });

  it("maps a missing native plugin to a capability error", async () => {
    const { host, bridge } = fixture();
    bridge.openTextFile.mockRejectedValueOnce({ code: "UNIMPLEMENTED" });
    expect(await host.openTextFile()).toMatchObject({
      ok: false,
      error: { code: "FILE_PICKER_UNAVAILABLE", category: "capability" },
    });
  });

  it("preserves text and sends versioned JSON and CSV requests", async () => {
    const { host, bridge } = fixture();
    expect(
      await host.openTextFile({ suggestedName: "workspace.json" }),
    ).toEqual({ ok: true, value: { content: "工作区 😀" } });
    expect(bridge.openTextFile).toHaveBeenCalledWith({
      version: 0,
      suggestedName: "workspace.json",
    });
    for (const [mimeType, suggestedName, content] of [
      ["application/json", "workspace.json", '{"name":"测试"}'],
      ["text/csv;charset=utf-8", "log.csv", '\ufeffAddress,Data\r\n1,"2"\r\n'],
    ] as const) {
      expect(
        await host.saveTextFile({ mimeType, suggestedName, content }),
      ).toEqual({ ok: true, value: { saved: true, filePath: null } });
      expect(bridge.saveTextFile).toHaveBeenLastCalledWith({
        version: 0,
        mimeType: mimeType.split(";")[0],
        suggestedName,
        content,
      });
    }
  });

  it("distinguishes empty files from cancellation and permits another operation", async () => {
    const { host, bridge } = fixture();
    bridge.openTextFile.mockResolvedValueOnce({ version: 0, content: null });
    expect(await host.openTextFile()).toEqual({
      ok: true,
      value: { content: null },
    });
    bridge.openTextFile.mockResolvedValueOnce({ version: 0, content: "" });
    expect(await host.openTextFile()).toEqual({
      ok: true,
      value: { content: "" },
    });
    bridge.saveTextFile.mockResolvedValueOnce({
      version: 0,
      saved: false,
      filePath: null,
    });
    expect(
      await host.saveTextFile({ suggestedName: "empty.txt", content: "" }),
    ).toEqual({ ok: true, value: { saved: false, filePath: null } });
    expect((await host.openTextFile()).ok).toBe(true);
  });

  it.each([
    ["FILE_PERMISSION_DENIED", "permission"],
    ["FILE_PICKER_UNAVAILABLE", "capability"],
    ["FILE_IO_FAILED", "persistence"],
    ["FILE_TOO_LARGE", "validation"],
    ["FILE_ENCODING_INVALID", "validation"],
    ["FILE_HOST_CLOSED", "cancellation"],
  ] as const)(
    "maps %s without disclosing provider text",
    async (code, category) => {
      const { host, bridge } = fixture();
      const error = { code, message: "content://private/secret.json" };
      bridge.openTextFile.mockRejectedValueOnce(error);
      bridge.saveTextFile.mockRejectedValueOnce(error);
      for (const result of [
        await host.openTextFile(),
        await host.saveTextFile({ suggestedName: "x.json", content: "{}" }),
      ]) {
        expect(result).toMatchObject({ ok: false, error: { code, category } });
        expect(JSON.stringify(result)).not.toContain("secret.json");
      }
      expect((await host.openTextFile()).ok).toBe(true);
    },
  );

  it.each([
    undefined,
    null,
    {},
    { version: 2, content: "text" },
    { version: 0, content: 3 },
    { version: 0, content: "text", uri: "content://private" },
  ])("rejects malformed read result %j", async (response) => {
    const { host, bridge } = fixture();
    bridge.openTextFile.mockResolvedValueOnce(response);
    expect(await host.openTextFile()).toMatchObject({
      ok: false,
      error: { code: "FILE_RESPONSE_INVALID" },
    });
  });

  it.each([
    { version: 0, saved: "true", filePath: null },
    { version: 2, saved: true, filePath: null },
    { version: 0, saved: true, filePath: "content://private" },
  ])("rejects malformed save result %j", async (response) => {
    const { host, bridge } = fixture();
    bridge.saveTextFile.mockResolvedValueOnce(response);
    expect(
      await host.saveTextFile({ suggestedName: "x.txt", content: "x" }),
    ).toMatchObject({ ok: false, error: { code: "FILE_RESPONSE_INVALID" } });
  });

  it.each([
    "../file.json",
    "C:\\file.json",
    ".",
    "..",
    " ",
    "x\u0000.json",
    "x".repeat(256),
  ])(
    "rejects invalid name %j before calling native code",
    async (suggestedName) => {
      const { host, bridge } = fixture();
      expect((await host.openTextFile({ suggestedName })).ok).toBe(false);
      expect(
        (await host.saveTextFile({ suggestedName, content: "{}" })).ok,
      ).toBe(false);
      expect(bridge.openTextFile).not.toHaveBeenCalled();
      expect(bridge.saveTextFile).not.toHaveBeenCalled();
    },
  );

  it("enforces byte limits for multibyte text before opening a picker", async () => {
    const { host, bridge } = fixture();
    const content = "é".repeat(ANDROID_TEXT_FILE_MAX_BYTES / 2 + 1);
    expect(
      await host.saveTextFile({ suggestedName: "large.txt", content }),
    ).toMatchObject({ ok: false, error: { code: "FILE_REQUEST_INVALID" } });
    expect(bridge.saveTextFile).not.toHaveBeenCalled();
  });

  it("rejects unsupported MIME types, versions and extra path fields", async () => {
    const { host, bridge } = fixture();
    expect(
      (
        await host.saveTextFile({
          suggestedName: "x.bin",
          content: "x",
          mimeType: "application/octet-stream",
        })
      ).ok,
    ).toBe(false);
    expect(bridge.saveTextFile).not.toHaveBeenCalled();
    expect(
      androidOpenTextFileParamsSchema.safeParse({ version: 2 }).success,
    ).toBe(false);
    expect(
      androidOpenTextFileParamsSchema.safeParse({
        version: 0,
        path: "/private",
      }).success,
    ).toBe(false);
    expect(
      androidSaveTextFileParamsSchema.safeParse({
        version: 0,
        suggestedName: "x.txt",
        content: "x",
        mimeType: "text/plain",
        uri: "content://private",
      }).success,
    ).toBe(false);
  });

  it("rejects concurrent reads and writes without queueing another picker", async () => {
    const { host, bridge } = fixture();
    let complete: (value: unknown) => void = () => {
      throw new Error("Read did not start");
    };
    bridge.openTextFile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const reading = host.openTextFile();
    expect(await host.openTextFile()).toMatchObject({
      ok: false,
      error: { code: "FILE_BUSY" },
    });
    expect(
      await host.saveTextFile({ suggestedName: "x.txt", content: "x" }),
    ).toMatchObject({ ok: false, error: { code: "FILE_BUSY" } });
    expect(bridge.openTextFile).toHaveBeenCalledTimes(1);
    expect(bridge.saveTextFile).not.toHaveBeenCalled();
    complete({ version: 0, content: null });
    expect((await reading).ok).toBe(true);
    expect((await host.openTextFile()).ok).toBe(true);
  });

  it("discards late results after disposal and rejects later calls", async () => {
    const { host, bridge } = fixture();
    let complete: (value: unknown) => void = () => {
      throw new Error("Read did not start");
    };
    bridge.openTextFile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const reading = host.openTextFile();
    host.dispose();
    complete({ version: 0, content: "stale" });
    expect(await reading).toMatchObject({
      ok: false,
      error: { code: "FILE_HOST_CLOSED" },
    });
    expect(await host.openTextFile()).toMatchObject({
      ok: false,
      error: { code: "FILE_HOST_CLOSED" },
    });
    expect(
      await host.saveTextFile({ suggestedName: "x.txt", content: "x" }),
    ).toMatchObject({ ok: false, error: { code: "FILE_HOST_CLOSED" } });
    expect(bridge.openTextFile).toHaveBeenCalledTimes(1);
    expect(bridge.saveTextFile).not.toHaveBeenCalled();
  });
});
