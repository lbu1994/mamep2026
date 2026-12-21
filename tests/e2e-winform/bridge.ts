import type { Page } from "@playwright/test";

interface Reply {
  channel: string;
  v: number;
  type: string;
  id: string;
  ok: boolean;
  error?: { code: string };
}

type Listener = (event: { data: Reply }) => void;

export interface WebView {
  addEventListener(type: "message", listener: Listener): void;
  removeEventListener(type: "message", listener: Listener): void;
  postMessage(message: unknown): void;
}

export async function request(page: Page, method: string, params: object) {
  const request = {
    channel: "mamep-transport",
    v: 0,
    type: "request",
    id: crypto.randomUUID(),
    method,
    params,
  };
  const reply = await page.evaluate(
    (input) =>
      new Promise<Reply>((resolve, reject) => {
        const bridge: WebView = Reflect.get(window, "chrome").webview;
        const timeout = setTimeout(() => {
          bridge.removeEventListener("message", listener);
          reject(new Error(`Missing response to ${input.method}`));
        }, 5000);
        const listener: Listener = ({ data }) => {
          if (data?.id !== input.id) return;
          clearTimeout(timeout);
          bridge.removeEventListener("message", listener);
          resolve(data);
        };
        bridge.addEventListener("message", listener);
        bridge.postMessage(input);
      }),
    request,
  );
  if (
    reply.channel !== request.channel ||
    reply.v !== request.v ||
    reply.type !== "response"
  )
    throw new Error(`Invalid WebView2 response to ${method}`);
  return reply;
}
