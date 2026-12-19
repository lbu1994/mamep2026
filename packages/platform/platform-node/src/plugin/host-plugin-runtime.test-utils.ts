import { extensionResources, packageContent } from "@mamep2026/plugin-api/host";
import { createHash } from "node:crypto";
import { ok, type Result } from "@mamep2026/domain";
import {
  createEmptyPluginStoreData,
  pluginApprovalContent,
  type PluginExecutionMode,
  type PluginStoreData,
  type PluginStorePort,
  type StoredPlugin,
  PLUGIN_API_VERSION,
} from "@mamep2026/plugin-api/host";

/** 内存插件存储（宿主 load/save 契约）。 */
export class MemoryPluginStore implements PluginStorePort {
  private data: PluginStoreData;

  constructor(data: PluginStoreData = createEmptyPluginStoreData()) {
    this.data = data;
  }

  setPlugins(plugins: StoredPlugin[]): void {
    this.data = { schemaVersion: 0, plugins };
  }

  async load(): Promise<Result<PluginStoreData>> {
    return ok(this.data);
  }

  async save(data: PluginStoreData): Promise<Result<void>> {
    this.data = data;
    return ok(undefined);
  }
}

/** 单文件 JS 插件 entry（注册同步能力；记录激活次数）。 */
export function entrySource(opts: {
  pluginId: string;
  transformId?: string;
  protocolId?: string;
  failOnActivate?: boolean;
  apiVersion?: string;
}): string {
  const fail = opts.failOnActivate === true ? `throw new Error("activate boom");` : "";
  const transform =
    opts.transformId === undefined
      ? ""
      : `
  const registered = ctx.registries.addressTransform.register({
    id: ${JSON.stringify(opts.transformId)},
    protocol: "rtu",
    apply: (address) => ({ ok: true, value: address - 1 }),
  });
  if (!registered.ok) throw new Error(registered.error.code);
`;
  const codec =
    opts.protocolId === undefined
      ? ""
      : `
  ctx.registries.protocol.registerFrame({
    transport: "rtu",
    protocolId: ${JSON.stringify(opts.protocolId)},
    encodeRead: () => new Uint8Array([1]),
    encodeWrite: () => new Uint8Array([2]),
    decodeResponse: () => ({ ok: true, value: { kind: "write" } }),
    parserFactory: () => ({ push: () => ({ done: false }) }),
    expectedLength: () => ({ normal: 5, exception: 5 }),
  });
`;
  return `
export const manifest = {
  id: ${JSON.stringify(opts.pluginId)},
  name: ${JSON.stringify(opts.pluginId)},
  version: "1.0.0",
  apiVersion: ${JSON.stringify(opts.apiVersion ?? PLUGIN_API_VERSION)},
  executionRequirements: { version: 0, requiredExecution: "same-process" },
  description: "host plugin test",
  platform: { web: true, node: true },
  permissions: [],
  contributes: ${JSON.stringify({
    ...(opts.protocolId
      ? {
          protocols: [
            {
              protocolId: opts.protocolId,
              framing: "custom-frame",
              titleKey: "protocol",
            },
          ],
        }
      : {}),
    ...(opts.transformId ? { addressTransforms: [{ id: opts.transformId, protocol: "rtu" }] } : {}),
  })},
};
export function activate(ctx) {
  const log = globalThis.__hostActivations || (globalThis.__hostActivations = []);
  log.push(${JSON.stringify(opts.pluginId)});
  ${fail}${transform}${codec}
}
`;
}

export function storedPlugin(opts: {
  pluginId: string;
  enabled?: boolean;
  executionMode?: PluginExecutionMode;
  source?: string;
  manifest?: unknown;
  apiVersion?: string;
}): StoredPlugin {
  const record: StoredPlugin = {
    manifest: {
      id: opts.pluginId,
      name: opts.pluginId,
      version: "1.0.0",
      apiVersion: opts.apiVersion ?? PLUGIN_API_VERSION,
      executionRequirements: { version: 0, requiredExecution: "same-process" },
      description: "host plugin test",
      platform: { web: true, node: true },
      requiredCapabilities: [],
      permissions: [],
      contributes: {},
    } as StoredPlugin["manifest"],
    enabled: opts.enabled ?? true,
    resources: extensionResources(
      opts.source ??
        entrySource({
          pluginId: opts.pluginId,
          transformId: "t",
        }),
    ),
    ...(opts.executionMode !== undefined
      ? { executionMode: opts.executionMode }
      : { executionMode: "same-process" as const }),
  };
  const declaration = record.resources?.[0]?.content?.match(/contributes: (\{.*\}),/);
  if (declaration?.[1]) record.manifest.contributes = JSON.parse(declaration[1]);
  record.integrity = {
    algorithm: "SHA-256",
    encoding: "utf-8",
    digest: createHash("sha256")
      .update(packageContent(record.manifest, record.resources), "utf8")
      .digest("hex"),
  };
  record.approval = {
    version: 0,
    contentDigest: createHash("sha256")
      .update(
        pluginApprovalContent(
          record.manifest,
          record.resources,
          record.executionMode,
          record.integrity,
        ),
      )
      .digest("hex"),
    permissions: [...record.manifest.permissions],
  };
  return record;
}

export function activations(): string[] {
  const scope = globalThis as unknown as { __hostActivations?: string[] };
  scope.__hostActivations = [];
  return scope.__hostActivations;
}
