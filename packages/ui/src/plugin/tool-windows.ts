import { create } from "zustand";

/** Tool views are session UI state, separate from persisted register sheets. */
export const useToolWindows = create<{
  active: string | null;
  open: string[];
  activate(key: string | null): void;
  close(key: string): void;
  retain(keys: string[]): void;
}>((set) => ({
  active: null,
  open: [],
  activate: (key) =>
    set((state) => ({
      active: key,
      open:
        key === null || state.open.includes(key)
          ? state.open
          : [...state.open, key],
    })),
  close: (key) =>
    set((state) => ({
      open: state.open.filter((item) => item !== key),
      active: state.active === key ? null : state.active,
    })),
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
