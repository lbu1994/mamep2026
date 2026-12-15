import { create } from "zustand";

/** Tool views are session UI state, separate from persisted register sheets. */
export const closePageHooks = new Map<string, () => Promise<void>>();
export const useToolWindows = create<{
  active: string | null;
  open: string[];
  generation: number;
  resetWorkspace(): void;
  activate(key: string | null): void;
  close(key: string): void;
  retain(keys: string[]): void;
}>((set) => ({
  active: null,
  open: [],
  generation: 0,
  resetWorkspace: () =>
    set(({ generation }) => ({
      open: [],
      active: null,
      generation: generation + 1,
    })),
  activate: (key) =>
    set((state) => ({
      active: key,
      open:
        key === null || state.open.includes(key)
          ? state.open
          : [...state.open, key],
    })),
  close: (key) => {
    const close = () =>
      set((state) => ({
        open: state.open.filter((item) => item !== key),
        active: state.active === key ? null : state.active,
      }));
    const hook = closePageHooks.get(key);
    if (hook)
      void hook().finally(() => {
        if (closePageHooks.get(key) === hook) close();
      });
    else close();
  },
  retain: (keys) =>
    set((state) => {
      const open = state.open.filter((key) => keys.includes(key));
      const active =
        state.active !== null && open.includes(state.active)
          ? state.active
          : null;
      return open.length === state.open.length && active === state.active
        ? state
        : { open, active };
    }),
}));
export function toolWindowKey(pluginId: string, toolId: string): string {
  return `tool:${encodeURIComponent(pluginId)}:${encodeURIComponent(toolId)}`;
}

export function openPluginPage(
  pluginId: string,
  page: { id: string; instance: string },
) {
  const base = toolWindowKey(pluginId, page.id);
  const state = useToolWindows.getState();
  const key =
    page.instance === "multiple" ? base + "#" + crypto.randomUUID() : base;
  state.activate(key);
}
