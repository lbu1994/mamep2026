import {
  PLUGIN_SANDBOX_LOADER_HASH,
  PLUGIN_SANDBOX_LOADER_SOURCE,
} from "./plugin-sandbox-loader";
import { createIdbKeyValueStore } from "../storage/indexeddb-repository";

export const preferences = createIdbKeyValueStore("mamep-plugin-preferences");
export function attach(
  container: HTMLElement,
  title: string,
  source: string,
  initial: unknown,
  port: MessagePort,
  onFault: (cause: string) => void,
) {
  const frame = document.createElement("iframe");
  frame.title = title;
  frame.style.cssText = "display:block;width:100%;height:100%;border:0";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.allow =
    "camera 'none'; microphone 'none'; geolocation 'none'; serial 'none'; usb 'none'; clipboard-read 'none'; clipboard-write 'none'";
  frame.referrerPolicy = "no-referrer";
  const policy =
    "default-src 'none'; script-src '" +
    PLUGIN_SANDBOX_LOADER_HASH +
    "' blob: 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none';";
  let loaded = false;
  frame.onload = () => {
    if (loaded) {
      onFault("Plugin navigation is not allowed.");
      return;
    }
    loaded = true;
    frame.contentWindow?.postMessage(
      { kind: "page", version: 0, source, initial },
      "*",
      [port],
    );
  };
  frame.srcdoc =
    '<html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><style>html,body,#root{height:100%;margin:0}*{box-sizing:border-box}</style></head><body><div id="root"></div><script>' +
    PLUGIN_SANDBOX_LOADER_SOURCE +
    "</script></body></html>";
  container.append(frame);
  return () => {
    frame.onload = null;
    frame.remove();
    port.close();
  };
}
