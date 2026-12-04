import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import App from "antd/es/app";
import { ok, type DeviceTransferRequest } from "@mamep2026/domain";
import {
  PLUGIN_API_VERSION,
  PluginRegistry,
  type ToolDefinition,
  type ToolRequest,
} from "@mamep2026/plugin-api";
import { makeHost } from "../test/make-app-host";
import { initI18n } from "../i18n";
import { DevicePluginTool } from "./DevicePluginTool";
import type { AppHost } from "../host";
import { readToolState, saveToolState } from "../plugin/tool-state";

const tool: ToolDefinition = {
  version: 1,
  id: "device",
  mode: "device",
  title: { "en-US": "Device fixture" },
  device: {
    resourceField: "resource",
    addressField: "address",
    fileResources: ["other"],
  },
  fields: [
    {
      id: "resource",
      type: "select",
      title: { "en-US": "Source" },
      initial: "data",
      options: [
        { value: "data", title: { "en-US": "Data" } },
        { value: "other", title: { "en-US": "Other" } },
      ],
    },
    {
      id: "address",
      type: "text",
      title: { "en-US": "Unit" },
      initial: "9",
      persist: false,
    },
    {
      id: "flag",
      type: "boolean",
      title: { "en-US": "Data option" },
      initial: true,
      persist: false,
      enabledWhen: { field: "resource", equals: "data" },
    },
    {
      id: "page",
      type: "select",
      title: { "en-US": "Other page" },
      initial: "0",
      options: [{ value: "0", title: { "en-US": "0" } }],
      enabledWhen: { field: "resource", equals: "other" },
    },
  ],
  input: {
    title: { "en-US": "Input" },
    formatField: "resource",
    fileValue: "unused",
  },
  outputs: [],
};
const exchange = { pdu: [0x41], response: [{ size: 2 }] };
const registries: PluginRegistry[] = [];
afterEach(async () => {
  cleanup();
  for (const registry of registries.splice(0)) await registry.dispose();
});

it("runs user-driven steps at the selected address, saves exact bytes and closes ownership", async () => {
  initI18n();
  const registry = new PluginRegistry();
  registries.push(registry);
  const events: string[] = [];
  registry.register(
    {
      id: "device-fixture",
      name: "Fixture",
      description: "Fixture",
      version: "1.0.0",
      apiVersion: PLUGIN_API_VERSION,
      platform: { web: true, node: false },
      permissions: [
        "ui-contribution",
        "communication",
        "device-write",
        "file-write",
      ],
      contributes: { tools: [tool] },
    },
    {
      approvedPermissions: [
        "ui-contribution",
        "communication",
        "device-write",
        "file-write",
      ],
      runtime: {
        activate() {},
        handleToolRequest(request: ToolRequest) {
          events.push(request.event);
          if (request.event === "start") return { exchange };
          if (request.event === "receive") {
            expect(request.response).toEqual([0x41, 7]);
            return { complete: true };
          }
          if (request.event === "query")
            return {
              notice: "Fixture information banner",
              result: {
                columns: [{ id: "value", title: { "en-US": "Value" } }],
                rows: [{ id: "0", value: "Received data" }],
                total: 1,
              },
            };
          if (request.event === "export")
            return {
              artifact: {
                name: "data.bin",
                mimeType: "application/octet-stream",
                size: 3,
                data: "AP+A",
              },
            };
          return {};
        },
      },
    },
  );
  const base = makeHost().host;
  const deviceTransfer = vi.fn(async (request: DeviceTransferRequest) =>
    ok(
      request.action === "open"
        ? { token: "lease" }
        : request.action === "exchange"
          ? { pdu: [0x41, 7] }
          : {},
    ),
  );
  const saveTextFile = vi.fn(async () => ok({ saved: true, filePath: null }));
  let connectionListener: Parameters<
    AppHost["subscribeConnectionState"]
  >[0] = () => {};
  const host = {
    ...base,
    pluginRegistry: registry,
    deviceTransfer,
    saveTextFile,
    subscribeConnectionState: (
      listener: Parameters<AppHost["subscribeConnectionState"]>[0],
    ) => {
      connectionListener = listener;
      return () => {};
    },
    getCommProperties: () => ({
      ...base.getCommProperties(),
      // The RTU host publishes the new state before replacing its session snapshot.
      connectionState: "disconnected" as const,
    }),
  };
  // Old workspace values must not override fields that now opt out of persistence.
  saveToolState(
    "device-fixture",
    {
      ...tool,
      fields: tool.fields.map(({ persist: _persist, ...field }) => field),
    },
    { resource: "data", address: "88", flag: false, page: "0" },
    "",
  );
  render(
    <App>
      <DevicePluginTool host={host} pluginId="device-fixture" tool={tool} />
    </App>,
  );
  const navigation = within(screen.getByRole("navigation", { name: "Source" }));
  const content = within(screen.getByRole("main"));
  expect(content.queryByRole("tab", { name: "Files" })).toBeNull();
  expect(
    content
      .getByRole("switch", { name: "Data option" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(screen.queryByRole("combobox", { name: "Other page" })).toBeNull();
  expect(navigation.queryByRole("switch")).toBeNull();
  expect(
    screen.getByRole<HTMLInputElement>("textbox", { name: "Unit" }).value,
  ).toBe("9");
  fireEvent.click(navigation.getByRole("button", { name: "Other" }));
  fireEvent.click(content.getByRole("tab", { name: "Files" }));
  expect(
    content.getByRole("tab", { name: "Files" }).getAttribute("aria-selected"),
  ).toBe("true");
  expect(screen.queryByRole("switch", { name: "Data option" })).toBeNull();
  expect(
    content
      .getByRole("combobox", { name: "Other page" })
      .hasAttribute("disabled"),
  ).toBe(false);
  expect(navigation.queryByRole("combobox")).toBeNull();
  fireEvent.click(navigation.getByRole("button", { name: "Data" }));
  expect(content.queryByRole("tab", { name: "Files" })).toBeNull();
  expect(
    content
      .getByRole("tab", { name: "Decoded data" })
      .getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.click(content.getByRole("switch", { name: "Data option" }));
  expect(
    content
      .getByRole("switch", { name: "Data option" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  fireEvent.click(navigation.getByRole("button", { name: "Other" }));
  fireEvent.click(navigation.getByRole("button", { name: "Data" }));
  // Keep the existing reset of non-persisted fields when the data source changes.
  expect(
    content
      .getByRole("switch", { name: "Data option" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  fireEvent.change(screen.getByRole("textbox", { name: "Unit" }), {
    target: { value: "12" },
  });
  expect(readToolState("device-fixture", tool).values).toMatchObject({
    address: "9",
    flag: true,
  });
  expect(deviceTransfer).not.toHaveBeenCalled();
  expect(
    screen
      .getByRole("button", { name: "Read selected" })
      .hasAttribute("disabled"),
  ).toBe(true);
  act(() => connectionListener("connected"));
  expect(
    screen
      .getByRole("button", { name: "Read selected" })
      .hasAttribute("disabled"),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Read selected" }));
  await screen.findByText("Received data");
  expect(screen.queryByText("Fixture information banner")).toBeNull();
  expect(screen.queryByText("No device connected")).toBeNull();
  await waitFor(() =>
    expect(deviceTransfer).toHaveBeenLastCalledWith({
      version: 1,
      action: "close",
      pluginId: "device-fixture",
      token: "lease",
    }),
  );
  expect(deviceTransfer.mock.calls[0]?.[0]).toMatchObject({
    action: "open",
    unitAddress: 12,
  });
  expect(events).toContain("finish");
  act(() => connectionListener("disconnected"));
  expect(
    screen
      .getByRole("button", { name: "Read selected" })
      .hasAttribute("disabled"),
  ).toBe(true);
  act(() => connectionListener("connected"));
  expect(
    screen
      .getByRole("button", { name: "Read selected" })
      .hasAttribute("disabled"),
  ).toBe(false);
  expect(screen.getByText("Received data")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Export BIN" }));
  await waitFor(() =>
    expect(saveTextFile).toHaveBeenCalledWith({
      suggestedName: "data.bin",
      content: "AP+A",
      encoding: "base64",
      mimeType: "application/octet-stream",
    }),
  );
});
