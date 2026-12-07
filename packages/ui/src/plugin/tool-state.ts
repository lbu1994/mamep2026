import { z } from "zod";
import {
  TOOL_LIMITS,
  toolValuesSchema,
  type ToolDefinition,
  type ToolValues,
} from "@mamep2026/plugin-api";
import type { PluginId } from "@mamep2026/domain";
import { useAppStore } from "../app-store";

const stateSchema = z
  .object({
    version: z.literal(0),
    values: toolValuesSchema,
    text: z.string().max(TOOL_LIMITS.textBytes),
  })
  .strict();
export function readToolState(
  pluginId: string,
  tool: ToolDefinition,
): { values: ToolValues; text: string } {
  const defaults = Object.fromEntries(
    tool.fields.map((field) => [field.id, field.initial]),
  );
  const record = useAppStore
    .getState()
    .workspace.pluginStates.find((item) => item.pluginId === pluginId);
  const saved = stateSchema.safeParse(record?.settings[`tool:${tool.id}`]);
  if (
    !saved.success ||
    new TextEncoder().encode(saved.data.text).length > TOOL_LIMITS.textBytes
  )
    return { values: defaults, text: "" };
  const values = { ...defaults };
  for (const field of tool.fields) {
    if (field.persist === false) continue;
    const value = saved.data.values[field.id];
    if (typeof value !== typeof field.initial) continue;
    if (
      field.type === "select" &&
      !field.options?.some((option) => option.value === value)
    )
      continue;
    if (value !== undefined) values[field.id] = value;
  }
  return { values, text: saved.data.text };
}
/** Only this tool's declared fields are saved; plugin code never receives the workspace. */
export function saveToolState(
  pluginId: string,
  tool: ToolDefinition,
  values: ToolValues,
  text: string,
): void {
  const declared = Object.fromEntries(
    tool.fields
      .filter((field) => field.persist !== false)
      .map((field) => [field.id, values[field.id] ?? field.initial]),
  );
  const checked = stateSchema.safeParse({ version: 0, values: declared, text });
  if (
    !checked.success ||
    new TextEncoder().encode(text).length > TOOL_LIMITS.textBytes
  )
    return;
  useAppStore.setState((state) => {
    const existing = state.workspace.pluginStates.find(
      (item) => item.pluginId === pluginId,
    );
    const record = existing ?? {
      pluginId: pluginId as PluginId,
      enabled: true,
      settings: {},
      lastKnownVersion: null,
      permissions: [],
    };
    return {
      workspace: {
        ...state.workspace,
        updatedAt: Date.now(),
        pluginStates: [
          ...state.workspace.pluginStates.filter(
            (item) => item.pluginId !== pluginId,
          ),
          {
            ...record,
            settings: { ...record.settings, [`tool:${tool.id}`]: checked.data },
          },
        ],
      },
    };
  });
}
export function removeToolState(pluginId: string): void {
  useAppStore.setState((state) => ({
    workspace: {
      ...state.workspace,
      updatedAt: Date.now(),
      pluginStates: state.workspace.pluginStates.filter(
        (item) => item.pluginId !== pluginId,
      ),
    },
  }));
}
