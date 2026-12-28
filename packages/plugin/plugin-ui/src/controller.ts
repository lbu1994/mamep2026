import type { DeviceTransfer, PluginPageContext } from "@mamep2026/plugin-sdk";
import type { DevicePdu } from "@mamep2026/plugin-api/sdk";

async function result<T>(operation: () => Promise<T>) {
  try {
    return { ok: true as const, value: await operation() };
  } catch (error) {
    return {
      ok: false as const,
      error: {
        code: "REQUEST_FAILED",
        category:
          error instanceof Error && "category" in error
            ? String(error.category)
            : "plugin",
        technicalMessage:
          error instanceof Error ? error.message : String(error),
      },
    };
  }
}
type Exchange = { version: 0; pluginId: string } & (
  | { action: "open"; unitAddress: number }
  | { action: "exchange"; token: string; request: DevicePdu }
  | { action: "close"; token: string }
);
export async function createController<Request, Reply>(
  context: PluginPageContext,
  parse: (data: unknown) => Reply,
  binary?: string,
) {
  let connection = await context.connection.getState();
  context.connection.onDidChange((value) => {
    connection = value;
  });
  let transfer: DeviceTransfer | undefined;
  let port: MessagePort | undefined;
  let worker: Worker | undefined;
  let sequence = 0;
  const pending = new Map<number, (value: unknown, error?: string) => void>();
  function stop(message: string) {
    for (const finish of pending.values()) finish(null, message);
    port?.close();
    port = undefined;
    if (worker) context.workers.terminate(worker);
    worker = undefined;
  }
  context.lifecycle.onDispose(() => stop("Page closed."));
  const initial = await context.storage.workspace.get("preferences");
  return {
    context,
    initial,
    invoke(input: Request): Promise<Reply> {
      return new Promise((resolve, reject) => {
        if (pending.size >= 32) throw new Error("Worker queue is full.");
        if (!port) {
          worker = context.workers.create("runtime");
          const { port1, port2 } = new MessageChannel();
          port = port1;
          port.onmessage = ({ data }) => {
            if (data?.version === 0)
              pending.get(data.id)?.(data.value, data.error);
          };
          worker.onerror = (event) => {
            event.preventDefault();
            stop(event.message || "Worker failed.");
          };
          const bytes = binary ? context.resources.get(binary) : undefined;
          worker.postMessage({ version: 0, bytes }, [port2]);
        }
        const id = ++sequence;
        const timeout = setTimeout(() => stop("Worker timed out."), 30000);
        pending.set(id, (value, error) => {
          clearTimeout(timeout);
          pending.delete(id);
          if (error) {
            reject(new Error(error));
            return;
          }
          try {
            resolve(parse(value));
          } catch (cause) {
            reject(cause);
          }
        });
        port.postMessage({ version: 0, id, input });
      });
    },
    deviceTransfer: context.env.hasCapability("device-transfer")
      ? (request: Exchange) =>
          result(async (): Promise<{ token?: string; pdu?: number[] }> => {
            if (request.action === "open") {
              transfer = await context.device.openTransfer({
                unitAddress: request.unitAddress,
                access: "exclusive",
              });
              return { token: context.lifecycle.instanceId };
            }
            if (!transfer || request.token !== context.lifecycle.instanceId)
              throw new Error("Session closed.");
            if (request.action === "exchange")
              return {
                pdu: Array.from(await transfer.exchange(request.request)),
              };
            const previous = transfer;
            transfer = undefined;
            await previous.close();
            return {};
          })
      : undefined,
    getCommProperties: () => ({
      connectionState: connection.state,
      protocol: connection.transport,
      unitId: connection.defaultUnitAddress,
    }),
    subscribeConnectionState(fn: (state: string) => void) {
      return context.connection.onDidChange((s) => fn(s.state)).dispose;
    },
    openBinaryFile: async (signal: AbortSignal, dropped?: File) => {
      const file = await context.files.open(dropped);
      if (signal.aborted) {
        file?.close();
        return null;
      }
      return file;
    },
    saveTextFile: (file: Parameters<typeof context.files.save>[0]) =>
      result(() => context.files.save(file)),
    copyTextToClipboard: (text: string) =>
      result(() => context.commands.copyText(text)),
    notify: (...args: Parameters<typeof context.notifications.show>) =>
      void context.notifications.show(...args).catch(() => undefined),
  };
}
export type Controller<Request, Reply> = Awaited<
  ReturnType<typeof createController<Request, Reply>>
>;
