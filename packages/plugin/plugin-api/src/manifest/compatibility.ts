import { createMamepError } from "@mamep2026/domain";
import { PLUGIN_API_VERSION } from "./manifest";

export type CompatibilityVerdict = "loadable" | "forbidden";

export interface CompatibilityResult {
  verdict: CompatibilityVerdict;
  /** 禁止加载时记录的原因。 */
  reason?: string;
}

export const PLUGIN_VERSION_INCOMPATIBLE = "PLUGIN_VERSION_INCOMPATIBLE";

export function checkCompatibility(apiVersion: string): CompatibilityResult {
  if (apiVersion === PLUGIN_API_VERSION) return { verdict: "loadable" };
  return {
    verdict: "forbidden",
    reason: `plugin apiVersion ${apiVersion} differs from host ${PLUGIN_API_VERSION}`,
  };
}

export function incompatibleError(
  pluginId: string,
  reason: string,
): ReturnType<typeof createMamepError> {
  return createMamepError({
    code: PLUGIN_VERSION_INCOMPATIBLE,
    category: "plugin",
    userMessageKey: "errors.pluginVersionIncompatible",
    technicalMessage: `plugin ${pluginId}: ${reason}`,
  });
}
