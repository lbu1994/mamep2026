import { fail, ok, type Result } from "@mamep2026/domain";
import {
  parsePluginJson,
  pluginPackageError,
  type PluginPackage,
} from "@mamep2026/plugin-api/host";
import { hashPluginContent } from "@mamep2026/platform-web";
export async function readDistribution(
  text: string,
): Promise<Result<PluginPackage>> {
  const parsed = parsePluginJson(text);
  if (parsed.ok && !parsed.value.manifest.contributes.deviceDescriptions)
    return parsed;
  try {
    if (!parsed.ok) {
      const input: unknown = JSON.parse(text);
      if (
        !input ||
        typeof input !== "object" ||
        "format" in input ||
        !("addressSpaces" in input)
      )
        return parsed;
      const { devicePackage } = await import("@mamep2026/plugin-api/devices");
      return parsePluginJson(
        JSON.stringify(await devicePackage(text, hashPluginContent)),
      );
    }
    const { packageDevices } = await import("@mamep2026/plugin-api/devices");
    packageDevices(parsed.value.manifest, parsed.value.resources ?? []);
    return ok(parsed.value);
  } catch (error) {
    return fail(
      pluginPackageError(
        error instanceof Error ? error.message : String(error),
      ),
    );
  }
}
