/** Bind the plugin's private request protocol to its dedicated worker. */
export function serveWorker<Request, Response>(
  activate: (asset: Uint8Array) => void,
  handle: (request: Request) => Response | Promise<Response>,
  transfer: (reply: Response) => Transferable[] = () => [],
) {
  self.onmessage = ({ data, ports }: MessageEvent) => {
    const port = ports[0];
    if (data?.version !== 0 || !port) return;
    self.onmessage = null;
    activate(data.bytes ?? new Uint8Array());
    port.onmessage = async ({ data }) => {
      if (data?.version !== 0 || !Number.isSafeInteger(data.id)) return;
      const { id, input } = data;
      try {
        const value = await handle(input);
        port.postMessage({ version: 0, id, value }, transfer(value));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        port.postMessage({ version: 0, id, error: message });
      }
    };
  };
}
