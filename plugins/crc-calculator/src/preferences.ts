import { z } from "zod";
import {
  TOOL_LIMITS,
  fieldsSchema,
  type ViewDefinition,
  type Fields,
} from "./model";
import { messages } from "./i18n";
import { notify, type Services } from "./services";

const stateSchema = z
  .object({
    version: z.literal(0),
    values: fieldsSchema,
    text: z.string().max(TOOL_LIMITS.textBytes),
  })
  .strict();
export function readPreferences(
  services: Services,
  tool: ViewDefinition,
): { values: Fields; text: string } {
  const defaults = Object.fromEntries(
    tool.fields.map((field) => [field.id, field.initial]),
  );
  const saved = stateSchema.safeParse(services.initial);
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
export function savePreferences(
  services: Services,
  tool: ViewDefinition,
  values: Fields,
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
  void services.context.storage.workspace
    .set("preferences", checked.data)
    .catch(() => notify(services, messages.saveFailed, "error"));
}
