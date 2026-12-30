import type { Controller } from "@mamep2026/plugin-ui";
import { localize } from "./i18n";
import type { Action, ViewDefinition, ViewUpdate } from "./model";
export type Services = Controller<Action, ViewUpdate>;

export function notify(
  services: Services,
  text: ViewDefinition["title"],
  level: "success" | "error",
) {
  const { env, lifecycle } = services.context;
  if (lifecycle.active) services.notify(localize(text, env.language), level);
}
