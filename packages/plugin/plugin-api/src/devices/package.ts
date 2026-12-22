import {
  devicePluginId,
  deviceText,
  type DeviceDescription,
} from "@mamep2026/domain";
import { parseDevice, type DeviceEnvironment } from "./validate";
import { type PluginManifest, PLUGIN_API_VERSION } from "../manifest/manifest";
import {
  createPluginIntegrity,
  type PluginPackage,
} from "../manifest/plugin-package";
import { packageContent, type PluginResource } from "../resources/resources";
import type { PluginContentHasher } from "../permissions/plugin-approval";
import { contributionSchemas } from "../contributions/builtin-contribution-points";

export async function devicePackage(
  text: string,
  hash: PluginContentHasher,
): Promise<PluginPackage> {
  const d = parseDevice(text);
  const manifest: PluginPackage["manifest"] = {
    id: devicePluginId(d),
    apiVersion: PLUGIN_API_VERSION,
    author: d.publisher,
    name: deviceText(d.name, d.defaultLanguage ?? "en-US"),
    version: d.version,
    description: deviceText(d.description, d.defaultLanguage ?? "en-US"),
    permissions: [],
    requiredCapabilities: [],
    platform: { web: true, node: true },
    contributes: { deviceDescriptions: [{ source: "device.json" }] },
  };
  const resources: PluginResource[] = [
    { path: "device.json", encoding: "utf-8", type: "json", content: text },
  ];
  return {
    format: "mamep-plugin",
    schemaVersion: 0,
    manifest,
    resources,
    integrity: await createPluginIntegrity(
      packageContent(manifest, resources),
      hash,
    ),
  };
}
export function packageDevices(
  manifest: PluginManifest,
  resources: readonly PluginResource[],
  env: DeviceEnvironment = {},
) {
  const entries = contributionSchemas.deviceDescriptions.parse(
    manifest.contributes.deviceDescriptions ?? [],
  );
  const result = new Map<
    string,
    { device: DeviceDescription; source: string }
  >();
  for (const entry of entries) {
    const resource = resources.find(
      (r) => r.path === entry.source && r.type === "json",
    );
    if (!resource?.content || resource.encoding !== "utf-8")
      throw Error("Missing UTF-8 JSON resource " + entry.source);
    const source = resource.content;
    const device = parseDevice(source, env);
    remember(resource, device);
    if (result.has(device.id)) throw Error("Duplicate device ID " + device.id);
    result.set(device.id, { device, source });
  }
  return result;
}

const summaries = new WeakMap<
  PluginResource,
  ReturnType<typeof rememberSummary>
>();
function rememberSummary(resource: PluginResource, device: DeviceDescription) {
  const { id, publisher, version, name, defaultLanguage } = device;
  return {
    source: resource.content,
    id,
    publisher,
    version,
    name,
    defaultLanguage,
    types: [
      ...new Set(
        Object.values(device.addressSpaces).flatMap((s) => s.tableTypes),
      ),
    ],
    ref: new WeakRef(device),
  };
}
function remember(resource: PluginResource, device: DeviceDescription) {
  const summary = rememberSummary(resource, device);
  summaries.set(resource, summary);
  return summary;
}
export function deviceSummary(resource: PluginResource) {
  const cached = summaries.get(resource);
  return cached?.source === resource.content
    ? cached
    : remember(resource, parseDevice(resource.content));
}
