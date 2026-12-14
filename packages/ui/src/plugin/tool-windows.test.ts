import { beforeEach, expect, it } from "vitest";
import { createEmptyWorkspace } from "@mamep2026/domain";
import type { ToolDefinition } from "@mamep2026/plugin-api/host";
import { useAppStore } from "../app-store";
import { useToolWindows, toolWindowKey } from "./tool-windows";
import { readToolState, saveToolState } from "./tool-state";
const tool: ToolDefinition = {
  mode:"form",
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
beforeEach(() => {
  useToolWindows.setState({ active: null, open: [] });
  useAppStore.setState({ workspace: createEmptyWorkspace() });
});
it("keeps one tool window and removes withdrawn contributions", () => {
  const key = toolWindowKey("example", "echo");
  useToolWindows.getState().activate(key);
  useToolWindows.getState().activate(key);
  expect(useToolWindows.getState().open).toEqual([key]);
  useToolWindows.getState().activate(null);
  expect(useToolWindows.getState().open).toEqual([key]);
  useToolWindows.getState().retain([]);
  expect(useToolWindows.getState().open).toEqual([]);
  expect(useToolWindows.getState().active).toBeNull();
});
it("round-trips only the namespaced form state through a workspace reload", () => {
  saveToolState("example", tool, { format: "file" }, "saved text");
  const workspace = JSON.parse(
    JSON.stringify(useAppStore.getState().workspace),
  );
  useAppStore.setState({ workspace });
  expect(readToolState("example", tool)).toEqual({
    values: { format: "file" },
    text: "saved text",
  });
  useToolWindows.getState().retain([]);
  expect(readToolState("example", tool).text).toBe("saved text");
  useAppStore.setState({workspace: createEmptyWorkspace()});
  expect(readToolState("example", tool)).toEqual({
    values: { format: "text" },
    text: "",
  });
});
