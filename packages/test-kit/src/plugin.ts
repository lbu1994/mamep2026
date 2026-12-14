import { createCodecRegistry } from "@mamep2026/communication";
import { createDataTypeResolver } from "@mamep2026/data-conversion";
import { ok } from "@mamep2026/domain";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PluginPersistenceCoordinator,
  PluginRegistry,
  createAddressAliasRegistry,
  createAddressTransformRegistry,
  createEmptyPluginStoreData,
  createUnavailableSyncRegistries,
  type PluginStoreData,
  type PluginStorePort,
} from "@mamep2026/plugin-api/host";

/** Copy snapshots at the storage boundary so live mutations cannot change saved data. */
export class MemoryPluginStore implements PluginStorePort {
  private data: PluginStoreData;

  constructor(initial = createEmptyPluginStoreData()) {
    this.data = structuredClone(initial);
  }

  async load() {
    return ok(structuredClone(this.data));
  }

  async save(data: PluginStoreData) {
    this.data = structuredClone(data);
    return ok(undefined);
  }
}

/** Wire production registries and persistence to an injected store, without a platform host. */
export function createPluginTestHarness(
  store: PluginStorePort = new MemoryPluginStore(),
) {
  const contributions = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS)
    contributions.registerPoint(point);
  const codecs = createCodecRegistry();
  const dataTypes = createDataTypeResolver();
  const transforms = createAddressTransformRegistry();
  const aliases = createAddressAliasRegistry();
  const registry = new PluginRegistry({
    contributionRegistry: contributions,
    syncRegistries: {
      codec: createUnavailableSyncRegistries().codec,
      createCodecScope: (pluginId) => codecs.createScope(pluginId),
      dataType: dataTypes,
      addressTransform: transforms,
      addressAlias: aliases,
    },
  });
  const persistence = new PluginPersistenceCoordinator(registry, store);
  persistence.start();
  return {
    registry,
    codecs,
    dataTypes,
    transforms,
    aliases,
    persistence,
    store,
    async dispose() {
      persistence.dispose();
      await registry.dispose();
    },
  };
}
