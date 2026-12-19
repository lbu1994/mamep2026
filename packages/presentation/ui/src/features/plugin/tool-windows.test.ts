import { beforeEach, expect, it } from "vitest";
import { createEmptyWorkspace } from "@mamep2026/domain";

import { useAppStore } from "../../state/app-store";
import { useToolWindows, toolWindowKey } from "./tool-windows";
import { initI18n } from "../../i18n";
beforeEach(() => {
  initI18n();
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
it("closes every instance on workspace replacement even when the workspace ID is unchanged", () => {
  const state = useAppStore.getState();
  useToolWindows.getState().activate(toolWindowKey("example", "echo"));
  state.setWorkspace(structuredClone(state.workspace));
  expect(useToolWindows.getState().open).toEqual([]);
});
