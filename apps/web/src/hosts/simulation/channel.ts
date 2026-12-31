import { simulationReply, simulationRequest } from "@mamep2026/platform-api";
import {
  createIdbKeyValueStore,
  type KeyValueStore,
} from "@mamep2026/platform-web";
import type { AppPlatformName } from "../../platform/platform-detect";
import type { Workspace } from "@mamep2026/domain";

declare global {
  interface Window {
    mamepSimulation?: {
      watch?(callback: () => void): () => void;
      request?(message: unknown): Promise<unknown>;
      post?(message: unknown): void;
    };
  }
}
export function desktopStorage() {
  return Boolean(
    window.mamepSimulation ||
    new URLSearchParams(location.search).has("mamepVscode"),
  );
}
export async function native(op: string, key?: string, value?: string) {
  const id = crypto.randomUUID();
  const body = simulationRequest.parse({
    channel: "simulation",
    version: 1,
    id,
    op,
    ...(key ? { key } : {}),
    ...(value !== undefined ? { value } : {}),
  });
  const request = window.mamepSimulation?.request;
  const response = await (request
    ? request(body)
    : new Promise<unknown>((resolve, reject) => {
        const end = () => {
          clearTimeout(timer);
          window.removeEventListener("message", receive);
        };
        function receive(event: MessageEvent) {
          if (
            !window.mamepSimulation?.post &&
            window.parent !== window &&
            event.source !== window.parent
          )
            return;
          const msg = simulationReply.safeParse(event.data);
          if (msg.success && msg.data.id === id) {
            end();
            resolve(msg.data);
          }
        }
        const timer = setTimeout(() => {
          end();
          reject(Error("Simulation host timed out"));
        }, 15000);
        window.addEventListener("message", receive);
        if (window.mamepSimulation?.post) window.mamepSimulation.post(body);
        else window.parent.postMessage(body, "*");
      }));
  const reply = simulationReply.parse(response);
  if (reply.id !== id || !reply.ok)
    throw Error(reply.value ?? "Simulation request failed");
  if (reply.value === null) return undefined;
  try {
    return JSON.parse(reply.value) as unknown;
  } catch {
    return reply.value;
  }
}
let localStore: KeyValueStore | undefined;
export function simulationStore(): KeyValueStore {
  if (!desktopStorage())
    return (localStore ??= createIdbKeyValueStore("mamep2026-simulation"));
  return {
    get: (key) => native("get", key),
    async put(key, data) {
      await native("put", key, JSON.stringify(data));
    },
    async delete(key) {
      await native("remove", key);
    },
  };
}
let winformReady: Promise<void> | undefined;
async function show(platform: AppPlatformName) {
  if (platform === "electron" || platform === "vscode") {
    await native("open");
    return;
  }
  if (
    (import.meta.env.DEV || import.meta.env.MODE === "android") &&
    platform === "android"
  ) {
    await (
      await import("@mamep2026/platform-android/capacitor")
    ).openAndroidSimulation();
    return;
  }
  if (platform === "winform") {
    const bridge = (
      await import("@mamep2026/platform-winform")
    ).resolveWebView2Messaging();
    if (!bridge) throw Error("Missing WebView2 bridge");
    winformReady ??= new Promise<void>((resolve) =>
      bridge.addEventListener("message", (e) => {
        if (e.data === "mamep.simulation.opened.v1") resolve();
      }),
    );
    bridge.postMessage("mamep.simulation.open.v1");
    await Promise.race([
      winformReady,
      new Promise((_, reject) =>
        setTimeout(() => reject(Error("Simulation window timed out")), 5000),
      ),
    ]);
  }
}
export async function launch(
  platform: AppPlatformName,
  preferences: Workspace["preferences"],
) {
  if (desktopStorage()) {
    await simulationStore().put("appearance", { version: 1, preferences });
  }
  await show(platform);
}
