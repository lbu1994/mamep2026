import {
  isPageThemeSnapshot,
  type DevicePdu,
  type PageNotificationType,
  type PageThemeSnapshot as ThemeSnapshot,
} from "@mamep2026/plugin-api/sdk";
import { applyTheme } from "./theme";
export type { PageNotificationType, ThemeSnapshot };
export interface ConnectionSnapshot {
  state: string;
  transport: "rtu" | "tcp" | null;
  generation: number;
  defaultUnitAddress: number;
}
export interface InitialState {
  pageId: string;
  platform: string;
  instanceId: string;
  language: string;
  theme: ThemeSnapshot;
  connection: ConnectionSnapshot;
  active: boolean;
  permissions: string[];
  capabilities: string[];
  workers: Record<string, string>;
  resources: Record<string, string | Uint8Array>;
}
export type Disposable = { dispose(): void };
type KeyEvent = { key: string; pressed: boolean };
export type FileSource = {
  name: string;
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
  close(): void;
};
type TransferRequest = { unitAddress: number; access: "exclusive" };
type SaveFile = {
  suggestedName: string;
  mimeType?: string;
  encoding?: "base64" | "utf8";
  content: string;
};
function signal<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    subscribe(fn: (value: T) => void) {
      listeners.add(fn);
      return {
        dispose() {
          listeners.delete(fn);
        },
      };
    },
    emit(value: T) {
      for (const fn of listeners) fn(value);
    },
  };
}
function createNotifications(send: (payload: { type: PageNotificationType; message: string }) => Promise<void>) {
  return {
    /** 同时显示全局提示和底部消息。文案由插件按当前语言提供。 */
    show: (message: string, type: PageNotificationType = "info") =>
      send({ type, message }),
  };
}
function createEnvironment(
  initial: InitialState,
  theme: ReturnType<typeof signal<ThemeSnapshot>>,
  language: ReturnType<typeof signal<string>>,
) {
  return {
    platform: initial.platform,
    get language() {
      return initial.language;
    },
    get theme() {
      return initial.theme;
    },
    hasCapability: (name: string) => initial.capabilities.includes(name),
    hasPermission: (id: string) => initial.permissions.includes(id),
    onDidChangeTheme: theme.subscribe,
    onDidChangeLanguage: language.subscribe,
  };
}

export function createContext(port: MessagePort, initial: InitialState) {
  const events = {
    active: signal<boolean>(),
    release: signal<void>(),
    theme: signal<ThemeSnapshot>(),
    language: signal<string>(),
    connection: signal<ConnectionSnapshot>(),
    key: signal<KeyEvent>(),
  };
  const closeHooks = new Set<() => Promise<void>>();
  const disposals = signal<void>();
  const pending = new Map<
    number,
    { finish: (result: unknown, error?: string, category?: string) => void }
  >();
  let sequence = 0;
  let stopped = false;
  const call = <T>(method: string, payload: unknown = null): Promise<T> =>
    new Promise((resolve, reject) => {
      if (stopped || pending.size >= 32)
        throw new Error("Page unavailable or request queue full.");
      const requestId = ++sequence;
      const timer = setTimeout(() => finish(null, "Request timed out."), 30000);
      function finish(data: unknown, error?: string, category?: string) {
        clearTimeout(timer);
        pending.delete(requestId);
        if (error) reject(Object.assign(new Error(error), { category }));
        else resolve(data as T);
      }
      pending.set(requestId, { finish });
      try {
        port.postMessage({ version: 0, requestId, method, payload });
      } catch (error) {
        finish(null, String(error));
      }
    });
  const storage = (area: string) => ({
    get: (key: string) =>
      call<unknown>("storage", { area, key, action: "get" }),
    set: (key: string, value: { version: number; [key: string]: unknown }) =>
      call<void>("storage", { area, key, value, action: "set" }),
    remove: (key: string) =>
      call<void>("storage", { area, key, action: "remove" }),
    keys: () => call<string[]>("storage", { area, action: "keys" }),
  });
  const workers = new Set<Worker>();
  const lifecycle = {
    pageId: initial.pageId,
    instanceId: initial.instanceId,
    get active() {
      return initial.active;
    },
    get visible() {
      return initial.active;
    },
    onDidShow: (fn: () => void) =>
      events.active.subscribe((active) => {
        if (active) fn();
      }),
    onDidHide: (fn: () => void) =>
      events.active.subscribe((active) => {
        if (!active) fn();
      }),
    onDidActivate: (fn: () => void) => lifecycle.onDidShow(fn),
    onDidDeactivate: (fn: () => void) => lifecycle.onDidHide(fn),
    onWillClose(fn: () => Promise<void>) {
      closeHooks.add(fn);
      return {
        dispose() {
          closeHooks.delete(fn);
        },
      };
    },
    onDispose: disposals.subscribe,
  };
  const context = {
    lifecycle,
    env: createEnvironment(initial, events.theme, events.language),
    connection: {
      getState: async () => initial.connection,
      onDidChange: events.connection.subscribe,
      showSettings: () => call<void>("settings"),
    },
    device: {
      readHoldingRegisters: (request: {
        address: number;
        quantity: number;
        unitAddress?: number;
      }) => call<number[]>("read", request),
      writeHoldingRegisters: (request: {
        address: number;
        values: number[];
        unitAddress?: number;
      }) => call<void>("write", request),
      async openTransfer(options: TransferRequest) {
        const id = await call<string>("open", options);
        return {
          exchange: (request: DevicePdu) =>
            call<Uint8Array>("exchange", { id, request }),
          close: () => call<void>("close", { id }),
          onDidInvalidate: (fn: () => void) =>
            events.connection.subscribe((s) => {
              if (s.state !== "connected") fn();
            }),
        };
      },
    },
    storage: {
      application: storage("application"),
      workspace: storage("workspace"),
      session: storage("session"),
    },
    files: {
      async open(dropped?: File): Promise<FileSource | null> {
        const file = await call<{
          name: string;
          size: number;
          id: string;
        } | null>("fileOpen", dropped ?? null);
        if (!file) return null;
        return {
          ...file,
          read: (offset, length) =>
            call<Uint8Array>("fileRead", { id: file.id, offset, length }),
          close() {
            void call("fileClose", file.id).catch(() => {});
          },
        };
      },
      async save({ content, ...options }: SaveFile) {
        const id = await call<string>("saveStart", options);
        for (let offset = 0; offset < content.length; offset += 32768)
          await call("saveChunk", {
            id,
            data: content.slice(offset, offset + 32768),
          });
        return call<{ saved: boolean }>("saveEnd", id);
      },
    },
    commands: {
      execute: (id: string) => call<void>("command", id),
      copyText: (text: string) => call<void>("copy", text),
    },
    keyboard: {
      register: (binding: { key: string }, fn: (event: KeyEvent) => void) =>
        events.key.subscribe((e) => {
          if (e.key === binding.key) fn(e);
        }),
      onDidReleaseAll: events.release.subscribe,
    },
    resources: { get: (path: string) => initial.resources[path] },
    workers: {
      create(id: string) {
        const source = initial.workers[id];
        if (stopped || typeof source !== "string" || workers.size >= 16)
          throw new Error("Worker is unavailable.");
        const url = URL.createObjectURL(
          new Blob([source], { type: "text/javascript" }),
        );
        try {
          const worker = new Worker(url);
          workers.add(worker);
          return worker;
        } finally {
          URL.revokeObjectURL(url);
        }
      },
      terminate(worker: Worker) {
        workers.delete(worker);
        worker.terminate();
      },
    },
    notifications: createNotifications((payload) => call<void>("notify", payload)),
    logger: { info: (message: string) => call<void>("log", message) },
  };
  port.onmessage = ({ data }) => {
    if (!data || data.version !== 0) return;
    switch (data.type) {
      case "reply":
        pending
          .get(data.requestId)
          ?.finish(data.value, data.error, data.category);
        break;
      case "connection":
        initial.connection = data.value;
        events.connection.emit(data.value);
        break;
      case "theme":
        if (!isPageThemeSnapshot(data.value)) return;
        initial.theme = data.value;
        events.theme.emit(data.value);
        break;
      case "language":
        initial.language = data.value;
        events.language.emit(data.value);
        break;
      case "key":
        events.key.emit(data.value);
        break;
      case "release":
        events.release.emit();
        break;
      case "active":
        initial.active = data.value;
        if (!data.value) events.release.emit();
        events.active.emit(data.value);
        break;
      case "ping":
        port.postMessage({ version: 0, type: "pong" });
        break;
      case "dispose":
        events.release.emit();
        void Promise.allSettled([...closeHooks].map(async (fn) => fn())).then(
          () => {
            stopped = true;
            disposals.emit();
            for (const worker of workers) worker.terminate();
            for (const request of pending.values())
              request.finish(null, "Page closed.");
            port.postMessage({ version: 0, type: "disposed" });
            port.close();
          },
        );
        break;
    }
  };
  window.addEventListener("blur", () => events.release.emit());
  return context;
}
export type PluginPageContext = ReturnType<typeof createContext>;
export type DeviceTransfer = Awaited<
  ReturnType<PluginPageContext["device"]["openTransfer"]>
>;
export type Mount = (
  root: HTMLElement,
  context: PluginPageContext,
) => Disposable | Promise<Disposable>;
export async function startPage(
  mount: Mount,
  root: HTMLElement,
  port: MessagePort,
  initial: InitialState,
) {
  for (const [path, value] of Object.entries(initial.resources))
    if (path.endsWith(".css") && typeof value === "string") {
      const style = document.createElement("style");
      style.textContent = value;
      document.head.append(style);
    }
  if (!isPageThemeSnapshot(initial.theme)) throw new Error("Invalid page theme.");
  const context = createContext(port, initial);
  applyTheme(initial.theme);
  const subscription = context.env.onDidChangeTheme(applyTheme);
  context.lifecycle.onDispose(() => subscription.dispose());
  const view = await mount(root, context);
  context.lifecycle.onDispose(() => view.dispose());
  port.postMessage({ version: 0, type: "ready" });
}
