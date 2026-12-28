import { z } from "zod";
import type { App as AntApp } from "antd";
import { createElement } from "react";
import { MessageContent, MessageMark } from "../logging/MessageContent";
import {
  devicePduSchema,
  pageNotificationSchema,
  TOOL_LIMITS,
} from "@mamep2026/plugin-api/host";
import type { PermissionId, PluginRegistry } from "@mamep2026/plugin-api/host";
import type { PluginId, Result } from "@mamep2026/domain";
import type { BinaryFileSource } from "@mamep2026/platform-api";
import type { AppHost } from "../../host/host";
import { useToolWindows } from "./tool-windows";
import { useAppStore } from "../../state/app-store";

const key = z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/);
const saved = z
  .object({ version: z.number().int().nonnegative() })
  .passthrough();
const records = z.record(key, saved);
const storage = z
  .object({
    area: z.enum(["application", "workspace", "session"]),
    key: key.optional(),
    action: z.enum(["get", "set", "remove", "keys"]),
    value: saved.optional(),
  })
  .strict();
const word = z.number().int().min(0).max(65535);
const address = z.object({
  address: word,
  unitAddress: z.number().int().min(1).max(255).optional(),
});
const options = z
  .object({
    suggestedName: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^\\/:*?"<>|\p{Cc}]+$/u),
    mimeType: z.string().max(128).optional(),
    encoding: z.enum(["base64", "utf8"]).optional(),
  })
  .strict();
type Access = NonNullable<ReturnType<PluginRegistry["pageAccess"]>>;
type Preferences = Awaited<
  ReturnType<NonNullable<AppHost["loadPageRuntime"]>>
>["preferences"];
const storageQueues = new Map<string, Promise<unknown>>();
function unwrap<T>(result: Result<T>) {
  if (!result.ok)
    throw Object.assign(
      new Error(result.error.technicalMessage ?? result.error.code),
      { category: result.error.category },
    );
  return result.value;
}
function denied(): never {
  throw new Error("Page operation is unavailable.");
}
type NotificationTarget = {
  title: string;
  message: Pick<ReturnType<typeof AntApp.useApp>["message"], "open">;
};
// 同一注册实例的页面共用提示。退场中的节点计时已结束，不能再用它的 key 接收新消息。
const noticeGenerations = new WeakMap<Access["manifest"], number>();
function publishNotification(
  host: AppHost,
  manifest: Access["manifest"],
  target: NotificationTarget,
  payload: unknown,
) {
  const { type, message } = pageNotificationSchema.parse(payload);
  const subject = target.title;
  host.pushMessage(type, "plugins.notification", message, { subject });
  const generation = noticeGenerations.get(manifest) ?? 0;
  void target.message.open({
    key: `plugin:${manifest.id}:${generation}`,
    onClose: () => noticeGenerations.set(manifest, generation + 1),
    type,
    className: "page-notification",
    icon: createElement(MessageMark, { level: type, compact: true }),
    content: createElement(MessageContent, { subject, text: message }),
  });
}
export function createPageSession(
  host: AppHost,
  pluginId: string,
  access: Access,
  preferences: Preferences,
  isActive: () => boolean,
  settings: boolean,
  notifications: () => NotificationTarget,
) {
  const controller = new AbortController();
  const channels = new Set<ReturnType<Access["communication"]>>();
  const workspaceGeneration = useToolWindows.getState().generation;
  const current = () =>
    !controller.signal.aborted &&
    access.current() &&
    workspaceGeneration === useToolWindows.getState().generation;
  const can = (permission: PermissionId) =>
    access.permissions.includes(permission);
  const scope = "pages." + pluginId;
  let session: z.infer<typeof records> = {};
  let transfer: { id: string; token: string } | undefined;
  let busy = false;
  let selecting = false;
  let generation = 0;
  const files = new Map<string, BinaryFileSource>();
  let output:
    | { id: string; options: z.infer<typeof options>; content: string }
    | undefined;
  function connection() {
    const c = host.getCommProperties();
    return {
      state: c.connectionState,
      transport: c.protocol,
      generation,
      defaultUnitAddress:
        host.getSession()?.getCurrentRoute()?.unitAddress ?? c.unitId ?? 1,
    };
  }
  async function release() {
    const previous = transfer;
    transfer = undefined;
    if (previous && host.deviceTransfer)
      unwrap(
        await host.deviceTransfer({
          version: 0,
          pluginId,
          action: "close",
          token: previous.token,
        }),
      );
  }
  function invalidate() {
    generation++;
    for (const channel of channels) channel.close();
    channels.clear();
    void release().catch((error: unknown) =>
      host.pushMessage("warning", "errors.internal", String(error)),
    );
  }
  async function accessStorage(request: z.infer<typeof storage>) {
    if (!can("storage") || !current()) denied();
    const { area, key: name, action } = request;
    const data =
      area === "application"
        ? await preferences.get(scope)
        : area === "session"
          ? session
          : useAppStore
              .getState()
              .workspace.pluginStates.find((item) => item.pluginId === pluginId)
              ?.settings.pages;
    if (!current()) denied();
    const items = records.parse(data ?? {});
    if (action === "keys") return Object.keys(items);
    if (!name || name in Object.prototype) denied();
    if (action === "get") return items[name];
    if (action === "remove") delete items[name];
    else items[name] = saved.parse(request.value);
    if (new TextEncoder().encode(JSON.stringify(items)).length > 1024 * 1024)
      throw new Error("Storage quota exceeded.");
    if (area === "session") session = items;
    else if (area === "application") await preferences.put(scope, items);
    else
      useAppStore.setState(({ workspace }) => {
        const existing = workspace.pluginStates.find(
          (item) => item.pluginId === pluginId,
        ) ?? {
          pluginId: pluginId as PluginId,
          enabled: true,
          settings: {},
          lastKnownVersion: null,
          permissions: [],
        };
        return {
          workspace: {
            ...workspace,
            updatedAt: Date.now(),
            pluginStates: [
              ...workspace.pluginStates.filter(
                (item) => item.pluginId !== pluginId,
              ),
              { ...existing, settings: { ...existing.settings, pages: items } },
            ],
          },
        };
      });
  }
  async function request(method: string, payload: unknown): Promise<unknown> {
    if (!current()) denied();
    if (
      !isActive() &&
      ![
        "storage",
        "close",
        "exchange",
        "fileRead",
        "fileClose",
        "saveChunk",
        "saveEnd",
        "log",
      ].includes(method)
    )
      denied();
    if (
      settings &&
      ["read", "write", "open", "exchange", "command"].includes(method)
    )
      denied();
    switch (method) {
      case "storage": {
        const parsed = storage.parse(payload);
        const task = (storageQueues.get(scope) ?? Promise.resolve()).then(() =>
          accessStorage(parsed),
        );
        const tail = task.catch(() => undefined);
        storageQueues.set(scope, tail);
        try {
          return await task;
        } finally {
          if (storageQueues.get(scope) === tail) storageQueues.delete(scope);
        }
      }
      case "settings":
        return useAppStore.getState().setConnectionModalOpen(true);
      case "notify":
        return publishNotification(host, access.manifest, notifications(), payload);
      case "log":
        return console.info(
          "[Plugin]",
          pluginId,
          z.string().max(1024).parse(payload),
        );
      case "command":
        return unwrap(
          await host.pluginRegistry.executeCommand(
            pluginId,
            key.parse(payload),
          ),
        );
      case "copy":
        return unwrap(
          await host.copyTextToClipboard(
            z.string().max(TOOL_LIMITS.textBytes).parse(payload),
          ),
        );
      case "read":
      case "write": {
        const req =
          method === "read"
            ? address
                .extend({ quantity: z.number().int().min(1).max(125) })
                .strict()
                .parse(payload)
            : address
                .extend({ values: z.array(word).min(1).max(123) })
                .strict()
                .parse(payload);
        if (channels.size >= 32 || connection().state !== "connected") denied();
        const channel = access.communication({
          unitAddress: req.unitAddress ?? connection().defaultUnitAddress,
          protocol: host.getCommProperties().protocol,
        });
        channels.add(channel);
        try {
          if ("quantity" in req)
            return unwrap(
              await channel.api.readRegisters({
                address: req.address,
                quantity: req.quantity,
              }),
            );
          return unwrap(
            await channel.api.writeRegisters({
              address: req.address,
              values: req.values,
            }),
          );
        } finally {
          channel.close();
          channels.delete(channel);
        }
      }
      case "open": {
        if (
          transfer ||
          busy ||
          !host.deviceTransfer ||
          !host.pluginRegistry.canUseDeviceTool(pluginId)
        )
          denied();
        const { unitAddress } = z
          .object({
            unitAddress: z.number().int().min(1).max(255),
            access: z.literal("exclusive"),
          })
          .strict()
          .parse(payload);
        const epoch = generation;
        busy = true;
        try {
          const { token } = unwrap(
            await host.deviceTransfer({
              version: 0,
              pluginId,
              action: "open",
              unitAddress,
            }),
          );
          if (!token) denied();
          transfer = { id: crypto.randomUUID(), token };
          if (!current() || epoch !== generation) {
            await release();
            denied();
          }
          return transfer.id;
        } finally {
          busy = false;
        }
      }
      case "exchange": {
        const req = z
          .object({ id: key, request: devicePduSchema })
          .strict()
          .parse(payload);
        const active = transfer;
        if (
          !active ||
          active.id !== req.id ||
          busy ||
          !host.deviceTransfer ||
          !host.pluginRegistry.canUseDeviceTool(pluginId)
        )
          denied();
        busy = true;
        try {
          const { pdu } = unwrap(
            await host.deviceTransfer({
              version: 0,
              pluginId,
              action: "exchange",
              token: active.token,
              request: req.request,
            }),
          );
          if (!current() || transfer !== active || !pdu) denied();
          return Uint8Array.from(pdu);
        } finally {
          busy = false;
        }
      }
      case "close":
        if (transfer?.id === z.object({ id: key }).strict().parse(payload).id)
          return release();
        return;
      case "fileOpen": {
        if (
          !can("file-read") ||
          !host.openBinaryFile ||
          selecting ||
          files.size >= 4
        )
          denied();
        const dropped =
          payload === null ? undefined : z.instanceof(File).parse(payload);
        if (dropped && dropped.size > TOOL_LIMITS.fileBytes) denied();
        selecting = true;
        try {
          const file = await host.openBinaryFile(controller.signal, dropped);
          if (!file) return null;
          if (!current() || file.size > TOOL_LIMITS.fileBytes) {
            file.close();
            denied();
          }
          const id = crypto.randomUUID();
          files.set(id, file);
          return { id, name: file.name, size: file.size };
        } finally {
          selecting = false;
        }
      }
      case "fileRead": {
        const { id, offset, length } = z
          .object({
            id: key,
            offset: z.number().int().nonnegative(),
            length: z.number().int().min(1).max(TOOL_LIMITS.chunkBytes),
          })
          .strict()
          .parse(payload);
        const file = files.get(id);
        if (!file || offset + length > file.size) denied();
        return file.read(offset, length);
      }
      case "fileClose": {
        const id = key.parse(payload);
        files.get(id)?.close();
        files.delete(id);
        return;
      }
      case "saveStart":
        if (!can("file-write") || output) denied();
        output = {
          id: crypto.randomUUID(),
          options: options.parse(payload),
          content: "",
        };
        return output.id;
      case "saveChunk": {
        const { id, data } = z
          .object({ id: key, data: z.string().max(32768) })
          .strict()
          .parse(payload);
        if (!output || output.id !== id) denied();
        if (
          output.content.length + data.length >
          (TOOL_LIMITS.fileBytes * 4) / 3 + 4
        ) {
          output = undefined;
          denied();
        }
        output.content += data;
        return;
      }
      case "saveEnd": {
        if (!output || key.parse(payload) !== output.id) denied();
        const { options: params, content } = output;
        output = undefined;
        return unwrap(
          await host.saveTextFile({
            suggestedName: params.suggestedName,
            ...(params.mimeType ? { mimeType: params.mimeType } : {}),
            ...(params.encoding ? { encoding: params.encoding } : {}),
            content,
          }),
        );
      }
      default:
        denied();
    }
  }
  return {
    request,
    connection,
    invalidate,
    current,
    dispose() {
      controller.abort();
      invalidate();
      for (const file of files.values()) file.close();
      files.clear();
      output = undefined;
    },
  };
}
