/** 插件声明使用局部名称，运行时跨插件引用使用完整名称。 */
export const pluginNamePattern = /^[a-z][a-z0-9-]{0,79}$/;
export function contributionId(owner: string, local: string): string {
  if (!pluginNamePattern.test(owner) || !pluginNamePattern.test(local))
    throw new Error("Invalid plugin or contribution ID");
  return `${owner}:${local}`;
}

export const PLUGIN_DATA_TYPE_MAX_UNITS = 120;
export function validPluginUnitCount(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= PLUGIN_DATA_TYPE_MAX_UNITS;
}

export function validPluginUnits(values: unknown, count: number): boolean {
  if (!Array.isArray(values) || values.length !== count) return false;
  for (const value of values)
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) return false;
  return true;
}
