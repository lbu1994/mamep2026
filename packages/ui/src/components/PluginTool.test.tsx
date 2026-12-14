import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PluginRegistry,
  PLUGIN_API_VERSION,
  type ToolDefinition,
} from "@mamep2026/plugin-api/host";
import { createEmptyWorkspace } from "@mamep2026/domain";
import { makeHost } from "../test/make-app-host";
import { useAppStore } from "../app-store";
import { useToolWindows } from "../plugin/tool-windows";
import { initI18n } from "../i18n";
import { MamepApp } from "../MamepApp";
// Load the lazy module before measuring user interaction in jsdom.
import "./PluginTool";

const tool: ToolDefinition = {
  mode: "form",
  version: 0,
  id: "echo",
  title: { "en-US": "Echo tool" },
  fields: [
    {
      id: "format",
      title: { "en-US": "Format" },
      type: "text",
      initial: "text",
    },
  ],
  sections: [
    {
      id: "main",
      title: { "en-US": "Echo controls" },
      controls: [
        {
          type: "textInput",
          title: { "en-US": "Input" },
          tooLarge: { "en-US": "Input too long" },
        },
        {
          type: "actions",
          buttons: [
            {
              title: { "en-US": "Run echo" },
              action: {
                type: "run",
                id: "echo",
                input: {
                  type: "text",
                  tooLarge: { "en-US": "Input too long" },
                },
              },
            },
          ],
        },
        { type: "output", id: "result", title: { "en-US": "Result" } },
      ],
    },
  ],
};
const singleButton: ToolDefinition = {
  mode: "form",
  version: 0,
  id: "ping",
  title: { "en-US": "Ping tool" },
  fields: [],
  sections: [
    {
      id: "main",
      title: { "en-US": "Actions" },
      controls: [
        {
          type: "actions",
          buttons: [
            {
              title: { "en-US": "Send ping" },
              action: { type: "run", id: "ping" },
            },
          ],
        },
      ],
    },
  ],
};
let registry: PluginRegistry;
beforeEach(() => {
  initI18n();
  useToolWindows.setState({ open: [], active: null });
  const contributionRegistry = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS)
    contributionRegistry.registerPoint(point);
  registry = new PluginRegistry({ contributionRegistry });
  registry.register(
    {
      id: "echo-plugin",
      name: "Echo",
      description: "Fixture",
      version: "1.0.0",
      apiVersion: PLUGIN_API_VERSION,
      platform: { web: true, node: false },
      permissions: ["ui-contribution"],
      contributes: { tools: [tool, singleButton] },
    },
    {
      source: "installed",
      approvedPermissions: ["ui-contribution"],
      runtime: {
        activate() {},
        handleToolRequest: (request) =>
          request.event === "finish" && request.toolId === "echo"
            ? { outputs: { result: "done" } }
            : {},
      },
    },
  );
  const workspace = createEmptyWorkspace();
  workspace.sheets = [];
  workspace.activeSheetId = null;
  useAppStore.setState({
    workspace,
    activeSheetId: null,
    host: { ...makeHost().host, pluginRegistry: registry },
    loaded: true,
    hostStatus: "ready",
    connectionState: "disconnected",
  });
});
afterEach(async () => {
  cleanup();
  await registry.dispose();
  useToolWindows.setState({ open: [], active: null });
});
it("opens one tool tab without register sheets and withdraws it on disable", async () => {
  render(<MamepApp />);
  const entry = await screen.findByRole("menuitem", { name: /Echo tool/ });
  fireEvent.click(entry);
  fireEvent.click(entry);
  const region = within(
    await screen.findByLabelText("Echo tool", { selector: "section" }),
  );
  const input = region.getByLabelText("Input", { selector: "textarea" });
  expect(screen.getAllByRole("tab", { name: /Echo tool/ })).toHaveLength(1);
  fireEvent.change(input, {
    target: { value: "remember" },
  });
  await waitFor(() =>
    expect(
      (region.getByRole("button", { name: "Run echo" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(region.getByRole("button", { name: "Run echo" }));
  const result = region.getByLabelText<HTMLInputElement>("Result");
  await waitFor(
    () =>
      expect(region.queryByRole("alert")?.textContent ?? result.value).toBe(
        "done",
      ),
    { timeout: 10000 },
  );
  await act(() => registry.setEnabled("echo-plugin", false));
  await waitFor(() =>
    expect(screen.queryByRole("tab", { name: /Echo tool/ })).toBeNull(),
  );
  expect(
    useAppStore.getState().workspace.pluginStates[0]?.settings,
  ).toMatchObject({ "tool:echo": { text: "remember" } });
  // Rendering the complete themed application in jsdom costs more than a single control.
}, 60000);

it("renders only the declared button and dispatches its action without an input stream", async () => {
  const invoke = vi.spyOn(registry, "invokeTool");
  render(<MamepApp />);
  fireEvent.click(await screen.findByRole("menuitem", { name: /Ping tool/ }));
  const region = within(
    await screen.findByRole("region", { name: "Ping tool" }),
  );
  const button = region.getByRole<HTMLButtonElement>("button", {
    name: "Send ping",
  });
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(region.getAllByRole("button")).toEqual([button]);
  expect(region.queryByRole("textbox")).toBeNull();
  expect(region.queryByRole("status")).toBeNull();
  expect(region.queryByRole("progressbar")).toBeNull();
  fireEvent.click(button);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "echo-plugin",
      expect.objectContaining({ event: "finish" }),
    ),
  );
  const requests = invoke.mock.calls.map(([, request]) => request);
  expect(requests.find((request) => request.event === "start")).toMatchObject({
    actionId: "ping",
  });
  expect(
    requests.find((request) => request.event === "start"),
  ).not.toHaveProperty("source");
  expect(requests.some((request) => request.event === "chunk")).toBe(false);
  expect(region.queryByRole("status")).toBeNull();
}, 60000);
