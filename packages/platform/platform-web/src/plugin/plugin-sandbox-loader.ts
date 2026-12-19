/** Fixed host bootstrap. Plugin source arrives only through the private port. */
export const PLUGIN_SANDBOX_LOADER_SOURCE = `addEventListener("message", function initialize(event) {
  if (event.source !== parent || event.ports.length !== 1) return;
  removeEventListener("message", initialize);
  const port = event.ports[0];
  try {
    if (event.data.kind === "page" && event.data.version === 0) {
      const url = URL.createObjectURL(new Blob([event.data.source],{type:"text/javascript"}));
      const fail = error => port.postMessage({version:0,type:"failed",message:String(error.message || error).slice(0,512)});
      addEventListener("error", fail);
      addEventListener("unhandledrejection", e=>fail(e.reason));
      import(url).then(module=>module.start(document.getElementById("root"),port,event.data.initial)).catch(fail).finally(()=>URL.revokeObjectURL(url));
      return;
    }
    const url = URL.createObjectURL(
      new Blob([event.data.bootstrap], { type: "text/javascript" }),
    );
    const worker = new Worker(url);
    worker.onmessage = (event) =>
      port.postMessage({ kind: "message", data: event.data });
    worker.onerror = (event) =>
      port.postMessage({ kind: "error", message: event.message });
    worker.onmessageerror = () =>
      port.postMessage({ kind: "error", message: "plugin message could not be deserialized" });
    port.onmessage = (event) => {
      if (event.data.kind === "terminate") {
        worker.terminate();
        URL.revokeObjectURL(url);
        port.close();
      } else worker.postMessage(event.data.data);
    };
    port.start();
  } catch (error) {
    port.postMessage({ kind: "error", message: String(error) });
  }
});`;

/** Exact CSP authorization for the fixed inline bootstrap. */
export const PLUGIN_SANDBOX_LOADER_HASH =
  "sha256-cAs6Zd5Y8Kc1HChBt6KT/oAfYSAfXPBQgAD/ZNQR0zk=";
