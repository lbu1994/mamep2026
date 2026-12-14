import { describe, expect, it } from "vitest";
import { PluginRegistry } from "./registry";
import { ContributionPointRegistry } from "./contributions";
import { BUILTIN_CONTRIBUTION_POINTS } from "./builtin-contribution-points";
import { PLUGIN_API_VERSION } from "./manifest";
import { isPluginMessageWithinBudget } from "./runtime-limits";
import {
  encodeToolBytes,
  decodeToolBytes,
  toolsContributionSchema,
  toolRequestSchema,
  toolReplySchema,
  type ToolDefinition,
  type ToolReply,
} from "./tools";

const tool: ToolDefinition = {
  mode: "form",
  version: 0,
  id: "echo",
  title: { "en-US": "Echo" },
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
const manifest = {
  id: "echo",
  name: "Echo",
  description: "Test tool",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  platform: { web: true, node: false },
  permissions: ["ui-contribution", "file-read"],
  contributes: { tools: [tool] },
};
describe("tool contracts", () => {
  it("bounds RGB565 runs by the declared pixel count and the unchanged message budget", () => {
    const reply = {
      pixelFrame: {
        format: "rgb565rle",
        width: 320,
        height: 240,
        data: encodeToolBytes(
          Uint8Array.from([255, 255, 255, 255, 1, 44, 0, 0]),
        ),
      },
    };
    expect(toolReplySchema.safeParse(reply).success).toBe(true);
    expect(
      isPluginMessageWithinBudget({
        version: 0,
        type: "tool-response",
        id: 1,
        reply,
      }),
    ).toBe(true);
    for (const data of [
      [0, 0, 0, 0],
      [255, 255, 0, 0, 255, 255, 0, 0],
      [1, 0, 0],
      [1, 0, 0, 0],
    ])
      expect(
        toolReplySchema.safeParse({
          pixelFrame: {
            ...reply.pixelFrame,
            data: encodeToolBytes(Uint8Array.from(data)),
          },
        }).success,
      ).toBe(false);
  });
  it("validates panel declarations and enforces device grants and declared input/output IDs", async () => {
    const title = { "en-US": "Panel" };
    const declaration = {
      ...tool,
      mode: "interactive",
      fields: [
        { id: "address", title, type: "text", initial: "255" },
        {
          id: "scale",
          title,
          type: "select",
          initial: "1",
          options: [1, 2, 3, 4, 5].map((value) => ({
            value: String(value),
            title,
          })),
        },
      ],
      sections: [
        {
          id: "screen",
          title,
          controls: [{ type: "pixelDisplay", title, width: 320, height: 240 }],
        },
      ],
      panel: {
        addressField: "address",
        scaleField: "scale",
        startTitle: title,
        stopTitle: title,
        idleTitle: title,
        runningTitle: title,
        stateTitles: {
          on: title,
          off: title,
          slow: title,
          fast: title,
          flash: title,
          unavailable: title,
          unknown: title,
        },
        indicators: [{ id: "power", title, description: title }],
        buttons: [{ id: "home", title, row: 1, column: 1 }],
      },
    };
    expect(toolsContributionSchema.safeParse([declaration]).success).toBe(true);
    for (const shortcut of [
      "F1",
      "F2",
      "F3",
      "F4",
      "F5",
      "F6",
      "ArrowUp",
      "ArrowDown",
      "Enter",
      "Escape",
    ])
      expect(
        toolsContributionSchema.safeParse([
          {
            ...declaration,
            panel: {
              ...declaration.panel,
              buttons: [{ ...declaration.panel.buttons[0], shortcut }],
            },
          },
        ]).success,
      ).toBe(true);
    expect(
      toolsContributionSchema.safeParse([
        {
          ...declaration,
          panel: {
            ...declaration.panel,
            buttons: [
              {
                ...declaration.panel.buttons[0],
                icon: "home",
                displayTitle: title,
              },
            ],
          },
        },
      ]).success,
    ).toBe(true);
    const grouped = {
      ...declaration.panel,
      buttonGroups: [{ id: "navigation", title }],
      buttons: [
        {
          id: "home",
          title,
          group: "navigation",
          style: "accent",
          row: 1,
          column: 1,
        },
      ],
    };
    expect(
      toolsContributionSchema.safeParse([{ ...declaration, panel: grouped }])
        .success,
    ).toBe(true);
    for (const panel of [
      {
        ...grouped,
        buttonGroups: [...grouped.buttonGroups, ...grouped.buttonGroups],
      },
      { ...grouped, buttonGroups: [{ id: "missing", title }] },
      { ...grouped, buttonGroups: undefined },
      {
        ...grouped,
        buttonGroups: [...grouped.buttonGroups, { id: "empty", title }],
      },
      { ...declaration.panel, addressField: "missing" },
      {
        ...declaration.panel,
        buttons: [{ id: "home", title, row: 1, column: 1, shortcut: "F7" }],
      },
      {
        ...declaration.panel,
        buttons: [
          { id: "home", title, row: 1, column: 1, shortcut: "F1" },
          { id: "other", title, row: 1, column: 2, shortcut: "F1" },
        ],
      },
      {
        ...declaration.panel,
        buttons: [...declaration.panel.buttons, ...declaration.panel.buttons],
      },
      {
        ...declaration.panel,
        buttons: [{ id: "home", title, row: 1, column: 3, span: 2 }],
      },
      {
        ...declaration.panel,
        buttons: [{ id: "home", title, row: 1, column: 1, icon: "unknown" }],
      },
    ])
      expect(
        toolsContributionSchema.safeParse([{ ...declaration, panel }]).success,
      ).toBe(false);
    for (const approved of [false, true]) {
      const registry = new PluginRegistry();
      let output: ToolReply = {};
      registry.register(
        {
          ...manifest,
          permissions: ["ui-contribution", "communication", "device-write"],
          contributes: { tools: [declaration] },
        },
        {
          runtime: { activate() {}, handleToolRequest: () => output },
          approvedPermissions: approved
            ? ["ui-contribution", "communication", "device-write"]
            : ["ui-contribution", "communication"],
        },
      );
      const request = {
        version: 0 as const,
        toolId: "echo",
        sessionId: "panel",
        event: "input" as const,
        keys: ["home"],
      };
      try {
        if (!approved) {
          await expect(registry.invokeTool("echo", request)).rejects.toThrow(
            "not authorized",
          );
          continue;
        }
        await expect(registry.invokeTool("echo", request)).resolves.toEqual({});
        await expect(
          registry.invokeTool("echo", { ...request, keys: ["undeclared"] }),
        ).rejects.toThrow("Unknown panel key");
        output = { indicators: { undeclared: { state: "on", lit: true } } };
        await expect(registry.invokeTool("echo", request)).rejects.toThrow(
          "does not match",
        );
        output = {
          indicators: { power: { state: "on", lit: true } },
          inputReady: true,
        };
        await expect(registry.invokeTool("echo", request)).resolves.toEqual(
          output,
        );
      } finally {
        await registry.dispose();
      }
    }
  });
  it("accepts a full RGB332 display within the unchanged message budget", () => {
    const reply = {
      pixelFrame: {
        format: "rgb332",
        width: 320,
        height: 240,
        data: encodeToolBytes(new Uint8Array(320 * 240)),
      },
    };
    expect(isPluginMessageWithinBudget(reply)).toBe(true);
    expect(toolReplySchema.safeParse(reply).success).toBe(true);
    for (const patch of [
      { width: 321 },
      { height: 241 },
      { format: "rgba8888" },
      { data: "AAAA" },
      { data: "AA=A" },
      { data: "A".repeat(102401) },
    ])
      expect(
        toolReplySchema.safeParse({
          pixelFrame: { ...reply.pixelFrame, ...patch },
        }).success,
      ).toBe(false);
  });
  it("limits each tool to one declared pixel display", () => {
    const display = {
      type: "pixelDisplay",
      width: 320,
      height: 240,
      title: tool.title,
    };
    const declaration = {
      ...tool,
      sections: [{ id: "screen", title: tool.title, controls: [display] }],
    };
    expect(toolsContributionSchema.safeParse([declaration]).success).toBe(true);
    expect(
      toolsContributionSchema.safeParse([
        {
          ...declaration,
          sections: [
            { ...declaration.sections[0], controls: [display, display] },
          ],
        },
      ]).success,
    ).toBe(false);
  });
  it("withdraws legacy and incomplete calculation declarations from the tool list", () => {
    const { sections, ...common } = tool;
    const legacy = {
      ...common,
      input: { title: tool.title, formatField: "format", fileValue: "file" },
      outputs: [],
    };
    const registry = new ContributionPointRegistry();
    for (const point of BUILTIN_CONTRIBUTION_POINTS)
      registry.registerPoint(point);
    for (const declaration of [
      { ...legacy, version: 0 },
      { ...legacy, version: 2, messages: { calculate: tool.title } },
      common,
      { ...tool, sections, messages: {} },
    ]) {
      expect(
        registry.addContributions("echo", { tools: [declaration] }),
      ).toHaveLength(1);
      expect(registry.getContributions("tools")).toEqual([]);
    }
  });
  it("validates optional device file resource declarations", () => {
    const device = {
      title: tool.title,
      id: tool.id,
      version: 0,
      mode: "device",
      device: { resourceField: "resource", addressField: "address" },
      fields: [
        {
          id: "resource",
          title: tool.title,
          type: "select",
          initial: "data",
          options: [
            { value: "data", title: tool.title },
            { value: "package", title: tool.title },
          ],
        },
        { id: "address", title: tool.title, type: "text", initial: "1" },
      ],
    };
    expect(toolsContributionSchema.safeParse([device]).success).toBe(true);
    for (const fileResources of [[], ["package"], ["data", "package"]])
      expect(
        toolsContributionSchema.safeParse([
          { ...device, device: { ...device.device, fileResources } },
        ]).success,
      ).toBe(true);
    for (const fileResources of [["unknown"], ["package", "package"], [true]])
      expect(
        toolsContributionSchema.safeParse([
          { ...device, device: { ...device.device, fileResources } },
        ]).success,
      ).toBe(false);
  });
  it("rejects unsafe export names and malformed binary data", () => {
    const artifact = {
      name: "data.bin",
      mimeType: "application/octet-stream",
      size: 3,
      data: "AP+A",
    };
    expect(toolReplySchema.safeParse({ artifact }).success).toBe(true);
    for (const name of [
      "../data.bin",
      "..",
      "dir\\data.bin",
      "bad\u0000name",
    ]) {
      expect(
        toolReplySchema.safeParse({ artifact: { ...artifact, name } }).success,
      ).toBe(false);
    }
    expect(
      toolReplySchema.safeParse({ artifact: { ...artifact, data: "AB==" } })
        .success,
    ).toBe(false);
    expect(
      toolsContributionSchema.safeParse([{ ...tool, mode: "device" }]).success,
    ).toBe(false);
  });
  it("rejects duplicate IDs, unknown rendering instructions and oversized messages", () => {
    expect(toolsContributionSchema.safeParse([tool]).success).toBe(true);
    expect(toolsContributionSchema.safeParse([tool, tool]).success).toBe(false);
    expect(
      toolsContributionSchema.safeParse([
        {
          ...tool,
          fields: [{ ...tool.fields[0], type: "boolean", initial: "text" }],
        },
      ]).success,
    ).toBe(false);
    const output = { type: "output", id: "out", title: tool.title };
    for (const controls of [
      [output, output],
      [{ type: "fields", items: [{ field: "unknown" }] }],
      [{ type: "progress", visibleWhen: { field: "unknown", equals: true } }],
      [
        {
          type: "actions",
          buttons: [{ title: tool.title, action: { type: "unknown" } }],
        },
      ],
    ]) {
      expect(
        toolsContributionSchema.safeParse([
          { ...tool, sections: [{ id: "main", title: tool.title, controls }] },
        ]).success,
      ).toBe(false);
    }
    expect(
      toolsContributionSchema.safeParse([{ ...tool, html: "<script>" }])
        .success,
    ).toBe(false);
    expect(
      toolRequestSchema.safeParse({
        version: 0,
        toolId: "echo",
        sessionId: "x",
        event: "chunk",
        data: "A".repeat(43693),
      }).success,
    ).toBe(false);
  });
  it("round-trips every byte and rejects noncanonical padding", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    expect(
      Buffer.from(decodeToolBytes(encodeToolBytes(bytes))).equals(
        Buffer.from(bytes),
      ),
    ).toBe(true);
    for (const invalid of ["AB==", "AA=", "A==="])
      expect(() => decodeToolBytes(invalid)).toThrow();
  });
  it("decodes large Base64 without a recursive regular expression", () => {
    const bytes = new Uint8Array(1024 * 1024);
    expect(
      Buffer.from(decodeToolBytes(encodeToolBytes(bytes))).equals(
        Buffer.from(bytes),
      ),
    ).toBe(true);
  });
  it("requires approved UI and file permissions", async () => {
    const registry = new PluginRegistry();
    registry.register(manifest, {
      runtime: { activate() {}, handleToolRequest: () => ({}) },
      approvedPermissions: ["ui-contribution"],
    });
    try {
      expect(registry.canUseToolFiles("echo")).toBe(false);
      await expect(
        registry.invokeTool("echo", {
          version: 0,
          toolId: "echo",
          sessionId: "a",
          event: "start",
          source: "file",
        }),
      ).rejects.toThrow(/authorized/);
      await expect(
        registry.invokeTool("echo", {
          version: 0,
          toolId: "missing",
          sessionId: "a",
          event: "change",
        }),
      ).rejects.toThrow();
    } finally {
      await registry.dispose();
    }
  });
  it("rejects undeclared pixel frames and dimensions different from the declaration", async () => {
    const frame = {
      format: "rgb332" as const,
      width: 1,
      height: 1,
      data: "AA==",
    };
    for (const width of [undefined, 2, 1]) {
      const declaration =
        width === undefined
          ? tool
          : {
              ...tool,
              sections: [
                {
                  id: "display",
                  title: tool.title,
                  controls: [
                    {
                      type: "pixelDisplay",
                      width,
                      height: 1,
                      title: tool.title,
                    },
                  ],
                },
              ],
            };
      const registry = new PluginRegistry();
      registry.register(
        { ...manifest, contributes: { tools: [declaration] } },
        {
          runtime: {
            activate() {},
            handleToolRequest: () => ({ pixelFrame: frame }),
          },
          approvedPermissions: ["ui-contribution"],
        },
      );
      try {
        const reply = registry.invokeTool("echo", {
          version: 0,
          toolId: "echo",
          sessionId: "frame",
          event: "finish",
        });
        if (width === 1)
          await expect(reply).resolves.toEqual({ pixelFrame: frame });
        else await expect(reply).rejects.toThrow("does not match");
      } finally {
        await registry.dispose();
      }
    }
  });
  it("rejects an old reply after disable", async () => {
    let finish: (reply: ToolReply) => void = () => {};
    const registry = new PluginRegistry();
    registry.register(manifest, {
      runtime: {
        activate() {},
        handleToolRequest: () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      },
      approvedPermissions: ["ui-contribution"],
    });
    const pending = registry.invokeTool("echo", {
      version: 0,
      toolId: "echo",
      sessionId: "a",
      event: "change",
    });
    await Promise.resolve();
    await registry.setEnabled("echo", false);
    finish({ outputs: { result: "stale" } });
    await expect(pending).rejects.toThrow(/revoked/);
    await registry.dispose();
  });
});

it("rejects ambiguous requests, missing event fields and implicit modes", () => {
  expect(
    toolsContributionSchema.safeParse([{ ...tool, mode: undefined }]).success,
  ).toBe(false);
  const base = { version: 0, toolId: "echo", sessionId: "session" };
  for (const event of [
    { event: "receive" },
    { event: "receive", response: [1], failure: "timeout" },
    { event: "chunk" },
    { event: "chunk", data: "A===" },
    { event: "input" },
    { event: "input", keys: ["a", "a"] },
    { event: "query", view: "hex" },
    { event: "export", offset: 0 },
    { event: "release", values: {} },
  ]) {
    expect(toolRequestSchema.safeParse({ ...base, ...event }).success).toBe(
      false,
    );
  }
  expect(
    toolRequestSchema.safeParse({
      ...base,
      event: "receive",
      failure: "timeout",
    }).success,
  ).toBe(true);
});

it("rejects undeclared actions, output, conflicting replies and cross-mode events", async () => {
  const registry = new PluginRegistry();
  let reply: ToolReply = {};
  registry.register(manifest, {
    approvedPermissions: ["ui-contribution"],
    runtime: { activate() {}, handleToolRequest: () => reply },
  });
  const base = { version: 0 as const, toolId: "echo", sessionId: "session" };
  try {
    await expect(
      registry.invokeTool("echo", {
        ...base,
        event: "start",
        actionId: "hidden",
      }),
    ).rejects.toThrow();
    await expect(
      registry.invokeTool("echo", {
        ...base,
        event: "query",
        view: "hex",
        offset: 0,
      }),
    ).rejects.toThrow();
    for (reply of [
      { outputs: { hidden: "bad" } },
      { values: { unknown: true } },
      { error: "bad", complete: true },
      { exchange: { pdu: [3], response: [{ size: 2 }] }, complete: true },
    ]) {
      await expect(
        registry.invokeTool("echo", { ...base, event: "finish" }),
      ).rejects.toThrow();
    }
  } finally {
    await registry.dispose();
  }
});
