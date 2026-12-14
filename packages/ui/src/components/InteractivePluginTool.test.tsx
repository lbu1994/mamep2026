import type { ConnectionState } from "@mamep2026/communication";
import { beforeEach, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import type {
  ToolDefinition,
  ToolPanel,
  ToolReply,
  ToolRequest,
} from "@mamep2026/plugin-api/host";
import { makeHost } from "../test/make-app-host";
import { initI18n } from "../i18n";
import { InteractivePluginTool } from "./InteractivePluginTool";

vi.mock("./ToolPixelDisplay", () => ({
  ToolPixelDisplay: ({ frame }: { frame?: { data: string } }) => (
    <output data-testid="frame">{frame?.data}</output>
  ),
}));

const title = (text: string) => ({ "en-US": text });
const panel: ToolPanel = {
  addressField: "address",
  scaleField: "scale",
  startTitle: title("Start"),
  stopTitle: title("End"),
  idleTitle: title("Stopped"),
  runningTitle: title("Active"),
  stateTitles: {
    off: title("off"),
    on: title("on"),
    slow: title("slow"),
    fast: title("fast"),
    flash: title("flash"),
    unavailable: title("unavailable"),
    unknown: title("unknown"),
  },
  indicators: [
    { id: "power", title: title("Power"), description: title("Power") },
  ],
  buttons: [{ id: "home", title: title("Home"), row: 1, column: 1 }],
};
const tool: Extract<ToolDefinition, { mode: "interactive" }> = {
  mode: "interactive",
  version: 0,
  id: "display",
  title: title("Test display"),
  panel,
  fields: [
    { id: "address", title: title("Address"), type: "text", initial: "255" },
    {
      id: "scale",
      title: title("Scale"),
      type: "select",
      initial: "1",
      options: [{ value: "1", title: title("x1") }],
    },
  ],
  sections: [
    {
      id: "screen",
      title: title("Screen"),
      controls: [
        { type: "pixelDisplay", width: 1, height: 1, title: title("LCD") },
      ],
    },
  ],
};
const exchange = { pdu: [3, 0, 70, 0, 1], response: [{ size: 4 }] };
const error = (category: "timeout" | "permission" | "cancellation") =>
  fail(
    createMamepError({
      code: category.toUpperCase(),
      category,
      userMessageKey: "errors.internal",
      technicalMessage: `${category} failure`,
    }),
  );

beforeEach(() => initI18n());

function fixture(handle: (request: ToolRequest) => ToolReply) {
  const { host } = makeHost();
  const properties = host.getCommProperties();
  let state: ConnectionState = "connected";
  let listener: (state: ConnectionState) => void = () => {};
  const unsubscribe = vi.fn();
  vi.spyOn(host, "getCommProperties").mockImplementation(() => ({
    ...properties,
    connectionState: state,
  }));
  vi.spyOn(host, "subscribeConnectionState").mockImplementation((callback) => {
    listener = callback;
    return unsubscribe;
  });
  const allowed = vi
    .spyOn(host.pluginRegistry, "canUseDeviceTool")
    .mockReturnValue(true);
  const invoke = vi
    .spyOn(host.pluginRegistry, "invokeTool")
    .mockImplementation(async (_id, request) => handle(request));
  const transfer = vi.fn<NonNullable<typeof host.deviceTransfer>>(
    async (request) =>
      request.action === "open"
        ? ok({ token: "one-connection" })
        : ok({ pdu: [3, 2, 0, 1] }),
  );
  host.deviceTransfer = transfer;
  const view = render(
    <InteractivePluginTool
      host={host}
      pluginId="fixture"
      tool={tool}
      panel={panel}
      isActive
    />,
  );
  const connect = (next: ConnectionState) => {
    state = next;
    listener(next);
  };
  const start = () =>
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
  return { transfer, invoke, allowed, connect, start, unsubscribe, view };
}

it("keeps the plugin's failure frame and continues to the next successful exchange", async () => {
  const f = fixture((request) => {
    if (request.event === "start") return { exchange };
    if (request.event === "receive")
      return request.failure
        ? {
            pixelFrame: { format: "rgb332", width: 1, height: 1, data: "lost" },
          }
        : {
            complete: true,
            pixelFrame: {
              format: "rgb332",
              width: 1,
              height: 1,
              data: "recovered",
            },
          };
    if (request.event === "tick") return { exchange };
    return {};
  });
  let exchanges = 0;
  f.transfer.mockImplementation(async (request) => {
    if (request.action === "open") return ok({ token: "one-connection" });
    if (request.action === "close") return ok({});
    return ++exchanges === 1 ? error("timeout") : ok({ pdu: [3, 2, 0, 1] });
  });
  f.start();
  await waitFor(() =>
    expect(screen.getByTestId("frame").textContent).toBe("lost"),
  );
  await waitFor(() =>
    expect(screen.getByTestId("frame").textContent).toBe("recovered"),
  );
  expect(exchanges).toBe(2);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(f.unsubscribe).toHaveBeenCalledOnce();
});

it("continues local rendering after disconnect without reusing the token after reconnect", async () => {
  let cancelled = false;
  let failures = 0;
  const f = fixture((request) => {
    if (request.event === "cancel") {
      cancelled = true;
      return {};
    }
    if (request.event === "receive") {
      failures++;
      return {
        complete: cancelled,
        exchange: cancelled ? undefined : exchange,
      };
    }
    return request.event === "start" ? { exchange } : {};
  });
  f.transfer.mockImplementation(async (request) => {
    if (request.action === "open") return ok({ token: "one-connection" });
    f.connect("disconnected");
    return error("cancellation");
  });
  f.start();
  await waitFor(() => expect(failures).toBeGreaterThan(1));
  const before = failures;
  act(() => f.connect("connected"));
  await waitFor(() => expect(failures).toBeGreaterThan(before));
  expect(
    f.transfer.mock.calls.filter(([request]) => request.action === "exchange"),
  ).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "End" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start" })).toBeTruthy(),
  );
  expect(cancelled).toBe(true);
  expect(f.unsubscribe).toHaveBeenCalledOnce();
});

it("ends the session on a permission failure", async () => {
  const f = fixture((request) =>
    request.event === "start" ? { exchange } : {},
  );
  f.transfer.mockImplementation(async (request) =>
    request.action === "open"
      ? ok({ token: "one-connection" })
      : request.action === "close"
        ? ok({})
        : error("permission"),
  );
  f.start();
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain(
      "permission failure",
    ),
  );
  expect(
    f.invoke.mock.calls.some(([, request]) => request.event === "receive"),
  ).toBe(false);
  expect(
    f.invoke.mock.calls.some(([, request]) => request.event === "release"),
  ).toBe(true);
});

it("stops local rendering when device permission is revoked", async () => {
  let failures = 0;
  const f = fixture((request) => {
    if (request.event === "receive") {
      failures++;
      return { exchange };
    }
    return request.event === "start" ? { exchange } : {};
  });
  f.transfer.mockImplementation(async (request) => {
    if (request.action === "open") return ok({ token: "one-connection" });
    f.connect("disconnected");
    return error("cancellation");
  });
  f.start();
  await waitFor(() => expect(failures).toBeGreaterThan(1));
  f.allowed.mockReturnValue(false);
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("revoked"),
  );
  expect(
    f.invoke.mock.calls.some(([, request]) => request.event === "release"),
  ).toBe(true);
  expect(f.unsubscribe).toHaveBeenCalledOnce();
});
