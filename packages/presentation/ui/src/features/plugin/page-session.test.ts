import { beforeEach, expect, it, vi } from "vitest";
import { createEmptyWorkspace, ok } from "@mamep2026/domain";
import {
  PluginRegistry,
  extensionResources,
  type PermissionId,
} from "@mamep2026/plugin-api/host";
import { makeHost } from "../../test/make-app-host";
import { initI18n } from "../../i18n";
import { useAppStore } from "../../state/app-store";
import { createPageSession } from "./page-session";

const permissions: PermissionId[] = [
  "ui-contribution",
  "storage",
  "communication",
  "device-write",
  "file-read",
  "file-write",
];
function fixture(grants = permissions, settings = false) {
  const id = "fixture";
  const registry = new PluginRegistry();
  registry.register(
    {
      id,
      name: "Fixture",
      version: "0.1.0",
      apiVersion: "0.0",
      description: "",
      platform: { web: true, node: false },
      permissions,
      contributes: {
        pages: [
          { id: "sample", title: { "en-US": "Sample" }, entry: "view.js" },
        ],
      },
    },
    {
      approvedPermissions: grants,
      resources: extensionResources("code", "view.js"),
      approval: {
        version: 0,
        permissions: grants,
        contentDigest: "a".repeat(64),
      },
    },
  );
  const access = registry.pageAccess(id);
  if (!access) throw new Error("Missing page");
  const host = makeHost().host;
  let active = true;
  const transfer = vi.fn<NonNullable<typeof host.deviceTransfer>>(
    async (request) =>
      ok(
        request.action === "open"
          ? { token: "host-secret" }
          : { pdu: [3, 2, 0, 1] },
      ),
  );
  const preferences = {
    get: vi.fn(async () => undefined),
    put: vi.fn(async () => {}),
  };
  const toast = vi.fn<ReturnType<typeof import("antd").App.useApp>["message"]["open"]>();
  const session = createPageSession(
    { ...host, pluginRegistry: registry, deviceTransfer: transfer },
    id,
    access,
    preferences,
    () => active,
    settings,
    () => ({ title: "Sample", message: { open: toast } }),
  );
  return {
    ...session,
    toast,
    pushMessage: host.pushMessage,
    registry,
    transfer,
    preferences,
    hide: () => {
      active = false;
    },
  };
}
const open = { access: "exclusive", unitAddress: 7 };
const request = { pdu: [3, 0, 0, 0, 1], response: [{ size: 4 }] };
beforeEach(() => {
  useAppStore.setState({ workspace: createEmptyWorkspace() });
});
it.each(["info", "success", "warning", "error"])(
  "同步发布 %s 提示和同级消息",
  async (type) => {
    const page = fixture();
    await page.request("notify", { type, message: " Done " });
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      key: "plugin:fixture:0",
      onClose: expect.any(Function),
      type,
      className: "page-notification",
      icon: expect.objectContaining({ props: { level: type, compact: true } }),
      content: expect.objectContaining({ props: { subject: "Sample", text: "Done" } }),
    });
    expect(page.pushMessage).toHaveBeenCalledExactlyOnceWith(
      type,
      "plugins.notification",
      "Done",
      { subject: "Sample" },
    );
    page.dispose();
  },
);
it("提示显示时原位更新，退场后下一条提示使用新的计时周期", async () => {
  const page = fixture();
  await page.request("notify", "one");
  await page.request("notify", "two");
  const current = page.toast.mock.lastCall?.[0];
  expect(current?.key).toBe("plugin:fixture:0");
  current?.onClose?.();
  await page.request("notify", "three");
  expect(page.toast.mock.lastCall?.[0].key).toBe("plugin:fixture:1");
  expect(page.pushMessage).toHaveBeenCalledTimes(3);
  page.dispose();
});
it("纯文本默认为信息，拒绝无效消息、隐藏实例和过期实例的通知", async () => {
  const page = fixture();
  await page.request("notify", "one");
  expect(page.pushMessage).toHaveBeenCalledWith(
    "info",
    "plugins.notification",
    "one",
    { subject: "Sample" },
  );
  for (const payload of [
    { type: "loading", message: "busy" },
    { type: "success", message: "ok", title: "host" },
    { type: "info", message: "x".repeat(1025) },
    { type: "error", message: {} },
    "  ",
  ])
    await expect(page.request("notify", payload)).rejects.toThrow();
  page.hide();
  await expect(page.request("notify", "hidden")).rejects.toThrow();
  expect(page.toast).toHaveBeenCalledOnce();
  expect(page.pushMessage).toHaveBeenCalledOnce();
  page.dispose();
  const next = fixture();
  await next.registry.setEnabled("fixture", false);
  await expect(next.request("notify", "stale")).rejects.toThrow();
  expect(next.toast).not.toHaveBeenCalled();
  expect(next.pushMessage).not.toHaveBeenCalled();
  next.dispose();
});
it("allows only an existing transfer while hidden and releases its private token on disposal", async () => {
  const page = fixture();
  const id = await page.request("open", open);
  expect(id).not.toBe("host-secret");
  page.hide();
  await expect(page.request("exchange", { id, request })).resolves.toEqual(
    Uint8Array.from([3, 2, 0, 1]),
  );
  await expect(
    page.request("exchange", { id: "host-secret", request }),
  ).rejects.toThrow();
  for (const method of [
    "open",
    "write",
    "read",
    "fileOpen",
    "command",
    "saveStart",
  ])
    await expect(page.request(method, open)).rejects.toThrow();
  page.dispose();
  expect(page.transfer).toHaveBeenLastCalledWith({
    version: 0,
    pluginId: "fixture",
    action: "close",
    token: "host-secret",
  });
  await expect(page.request("exchange", { id, request })).rejects.toThrow();
  expect(page.transfer).toHaveBeenCalledTimes(3);
});
it("drops a late reply on disconnect and never revives a transfer after re-enabling", async () => {
  const page = fixture();
  const id = await page.request("open", open);
  const pending = page.request("exchange", { id, request });
  page.invalidate();
  await expect(pending).rejects.toThrow();
  await expect(page.request("exchange", { id, request })).rejects.toThrow();
  await page.registry.setEnabled("fixture", false);
  await page.registry.setEnabled("fixture", true);
  await expect(page.request("open", open)).rejects.toThrow();
  page.dispose();
});
it("rejects malformed or forged payloads before dispatch and denies device access in settings", async () => {
  for (const page of [
    fixture(["ui-contribution"]),
    fixture(permissions, true),
  ]) {
    await expect(page.request("open", open)).rejects.toThrow();
    expect(page.transfer).not.toHaveBeenCalled();
    page.dispose();
  }
  const page = fixture();
  for (const invalid of [
    { ...open, unitAddress: 0 },
    { ...open, pluginId: "other" },
    { ...open, unitAddress: 256 },
  ])
    await expect(page.request("open", invalid)).rejects.toThrow();
  expect(page.transfer).not.toHaveBeenCalled();
  const id = await page.request("open", open);
  await expect(
    page.request("exchange", { id, request: { ...request, pdu: [256] } }),
  ).rejects.toThrow();
  await expect(
    page.request("saveStart", { suggestedName: "../private" }),
  ).rejects.toThrow();
  expect(page.transfer).toHaveBeenCalledOnce();
  page.dispose();
});
it("keeps versioned storage in its declared scope across instances and rejects foreign keys", async () => {
  const page = fixture();
  const payload = {
    area: "workspace",
    key: "form",
    action: "set",
    value: { version: 0, text: "saved" },
  };
  await page.request("storage", payload);
  await page.request("storage", { ...payload, area: "session" });
  await page.request("storage", { ...payload, area: "application" });
  expect(page.preferences.put).toHaveBeenCalledWith("pages.fixture", {
    form: payload.value,
  });
  expect(useAppStore.getState().workspace.pluginStates).toMatchObject([
    { pluginId: "fixture", settings: { pages: { form: payload.value } } },
  ]);
  page.dispose();
  const next = fixture();
  await expect(
    next.request("storage", { area: "workspace", action: "get", key: "form" }),
  ).resolves.toEqual(payload.value);
  await expect(
    next.request("storage", { area: "session", action: "get", key: "form" }),
  ).resolves.toBeUndefined();
  for (const invalid of [
    { ...payload, key: "__proto__" },
    { ...payload, pluginId: "other" },
    { ...payload, value: {} },
  ])
    await expect(next.request("storage", invalid)).rejects.toThrow();
  next.dispose();
});

it("invalidates pending page access on same-ID workspace replacement", async () => {
  const page = fixture();
  initI18n();
  const state = useAppStore.getState();
  const pending = page.request("storage", {
    area: "workspace",
    key: "state",
    action: "set",
    value: { version: 0 },
  });
  state.setWorkspace(structuredClone(state.workspace));
  await expect(pending).rejects.toThrow();
  expect(page.current()).toBe(false);
  expect(useAppStore.getState().workspace.pluginStates).toHaveLength(0);
  page.dispose();
});
