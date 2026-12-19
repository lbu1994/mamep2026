import { BUILTIN_CONTRIBUTION_POINTS } from "./contributions/builtin-contribution-points";
import { ContributionPointRegistry } from "./contributions/contributions";
import { PluginRegistry, type PluginRegistryOptions } from "./registry/registry";
export { pluginPackageSchema, packagedManifestSchema } from "./manifest/plugin-package";

/** 按生产环境相同的贡献点定义装配，通信与同步能力由测试注入。 */
export function createTestRegistry(
  options: Omit<PluginRegistryOptions, "contributionRegistry"> = {},
) {
  const contributionRegistry = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS)
    contributionRegistry.registerPoint(point);
  return new PluginRegistry({ ...options, contributionRegistry });
}
