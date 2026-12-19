import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PluginRegistry,
  PLUGIN_API_VERSION,
} from "@mamep2026/plugin-api/host";
import { createEmptyWorkspace } from "@mamep2026/domain";
import { makeHost } from "../../test/make-app-host";
import { useAppStore } from "../../state/app-store";
import { useToolWindows } from "./tool-windows";
import { initI18n } from "../../i18n";
import { MamepApp } from "../../app/MamepApp";
// Load the lazy module before measuring user interaction in jsdom.
import "./PluginPageHost";
import "../register-table/components/RegisterTable";

const page = { id: "echo", title: { "en-US": "Echo tool" }, entry: "page.js" };
const attach = vi.fn(
  (
    container: HTMLElement,
    _title: string,
    source: string,
    _state: unknown,
    port: MessagePort,
  ) => {
    const button = document.createElement("button");
    button.textContent = source;
    container.append(button);
    button.onclick = () =>
      port.postMessage({
        version: 0,
        requestId: 1,
        method: "storage",
        payload: {
          area: "workspace",
          key: "form",
          action: "set",
          value: { version: 0, text: "remember" },
        },
      });
    return () => {
      button.remove();
      port.close();
    };
  },
);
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
      permissions: ["ui-contribution", "storage"],
      contributes: {
        pages: [
          page,
          {
            ...page,
            id: "ping",
            instance: "multiple",
            title: { "en-US": "Ping tool" },
          },
        ],
      },
    },
    {
      source: "installed",
      approvedPermissions: ["ui-contribution", "storage"],
      resources: [
        {
          path: "page.js",
          type: "javascript",
          encoding: "utf-8",
          content: "Send ping",
        },
      ],
      approval: {
        version: 0,
        permissions: ["ui-contribution", "storage"],
        contentDigest: "a".repeat(64),
      },
    },
  );
  const workspace = createEmptyWorkspace();
  workspace.sheets = [];
  workspace.activeSheetId = null;
  useAppStore.setState({
    workspace,
    activeSheetId: null,
    host: {
      ...makeHost().host,
      pluginRegistry: registry,
      loadPageRuntime: async () => ({
        attach,
        preferences: { get: async () => undefined, put: async () => {} },
      }),
    },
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
  const button = await screen.findByRole("button", { name: "Send ping" });
  expect(screen.getAllByRole("tab", { name: /Echo tool/ })).toHaveLength(1);
  expect(button.parentElement?.children).toHaveLength(1);
  fireEvent.click(button);
  await waitFor(() =>
    expect(
      useAppStore.getState().workspace.pluginStates[0]?.settings,
    ).toMatchObject({ pages: { form: { version: 0, text: "remember" } } }),
  );
  await act(() => registry.setEnabled("echo-plugin", false));
  await waitFor(() =>
    expect(screen.queryByRole("tab", { name: /Echo tool/ })).toBeNull(),
  );
  expect(button.isConnected).toBe(false);
}, 60000);
it("creates distinct multiple instances only on explicit opens", async () => {
  render(<MamepApp />);
  const entry = await screen.findByRole("menuitem", { name: /Ping tool/ });
  expect(screen.queryByRole("button", { name: "Send ping" })).toBeNull();
  fireEvent.click(entry);
  await screen.findByRole("button", { name: "Send ping" });
  fireEvent.click(entry);
  await waitFor(() =>
    expect(screen.getAllByRole("tab", { name: /Ping tool/ })).toHaveLength(2),
  );
  expect(useToolWindows.getState().open).toHaveLength(2);
}, 60000);
