import {
  createMamepError,
  DEFAULT_ADDRESS_LAYOUT,
  contributionId,
  validPluginUnitCount,
  isBuiltinDataType,
  fail,
  ok,
  type Result,
} from "@mamep2026/domain";
import { pluginPermissionDenied } from "../permissions/authorization";
import { transformProtocol, ownedCodec } from "../contracts/declarations";
import {
  type PluginSyncRegistries,
  type PluginRegisteredCodec,
  type PluginHostSyncRegistries,
} from "../runtime/lifecycle";
import type { PluginLoadError, RegisteredPlugin } from "./registry-types";

export function createRegistrationScope(
  pluginId: string,
  plugin: RegisteredPlugin,
  host: PluginHostSyncRegistries,
) {
  const scope = host.createCodecScope(pluginId);
  const declared = plugin.declared;
  const full = (id: string) => contributionId(pluginId, id);
  const denied = () =>
    fail(pluginPermissionDenied("Contribution not declared or registration closed"));
  const ids = {
    tables: new Set<string>(),
    protocols: new Set<string>(),
    dataTypes: new Set<string>(),
    transforms: new Set<string>(),
    addressAliases: new Set<string>(),
  };
  plugin.registeredIds = ids;

  const stagedData = new Map<string, NonNullable<ReturnType<typeof host.dataType.get>>>();
  const stagedTransforms = new Map<
    string,
    NonNullable<ReturnType<typeof host.addressTransform.get>>
  >();
  const stagedAliases = new Map<string, NonNullable<ReturnType<typeof host.addressAlias.get>>>();
  const stagedProtocols = new Set<string>();
  const conflict = (id: string) =>
    fail(
      createMamepError({
        code: "PLUGIN_CONTRIBUTION_CONFLICT",
        category: "plugin",
        userMessageKey: "errors.pluginRuntimeNotAvailable",
        technicalMessage: `Contribution already registered: ${id}`,
      }),
    );
  const status = { current: true, published: false };
  const pending: Array<() => Result<void>> = [];
  const register = (publish: () => Result<void>): Result<void> => {
    if (!status.current) return fail(pluginPermissionDenied("registration was revoked"));
    if (status.published) return denied();
    pending.push(publish);
    return ok(undefined);
  };
  return {
    pluginId,
    host,
    scope,
    declared,
    full,
    denied,
    ids,
    stagedData,
    stagedTransforms,
    stagedAliases,
    stagedProtocols,
    conflict,
    status,
    pending,
    register,
  };
}
type RegistrationScope = ReturnType<typeof createRegistrationScope>;

export function bindRegistrationLifetime(
  context: RegistrationScope,
  plugin: RegisteredPlugin,
  loadErrors: PluginLoadError[],
) {
  const {
    pluginId,
    host,
    scope,
    declared,
    full,
    ids,
    stagedData,
    stagedTransforms,
    stagedAliases,
    stagedProtocols,
    status,
    pending,
  } = context;
  plugin.publishRegistrations = () => {
    if (!status.current) return;
    for (const publish of pending) {
      const result = publish();
      if (!result.ok) throw new Error(result.error.technicalMessage ?? result.error.code);
    }
    for (const table of declared.tables) {
      const layout = table.addressLayout;
      const defaultId = layout?.defaultDataType;
      const dependencies = [
        ...(layout?.scalarTypes?.map((o) => o.type) ?? []),
        ...(defaultId && !isBuiltinDataType(defaultId) ? [defaultId] : []),
      ];
      if (!declared.protocols.some((p) => p.protocolId === table.protocolId)) continue;
      if (
        !ids.protocols.has(full(table.protocolId)) ||
        (table.addressAlias && !ids.addressAliases.has(full(table.addressAlias.id))) ||
        dependencies.some((id) => !ids.dataTypes.has(full(id)))
      ) {
        loadErrors.push({
          pluginId,
          errorCode: "PLUGIN_CONTRIBUTION_INVALID",
          message: `Missing runtime dependency for table: ${table.id}`,
        });
        continue;
      }
      ids.tables.add(table.id);
    }
    status.published = true;
    stagedData.clear();
    stagedTransforms.clear();
    stagedAliases.clear();
    stagedProtocols.clear();
    pending.length = 0;
  };
  plugin.revokeListeners.add(() => {
    status.current = false;
    stagedData.clear();
    stagedTransforms.clear();
    stagedAliases.clear();
    stagedProtocols.clear();
    pending.length = 0;
    scope.dispose();
    for (const id of ids.dataTypes) host.dataType.remove(id);
    for (const id of ids.transforms) host.addressTransform.remove(id);
    for (const id of ids.addressAliases) host.addressAlias.remove(id);
  });
}

function createCodecRegistrar(context: RegistrationScope) {
  const { pluginId, scope, declared, denied, ids, stagedProtocols, conflict, status, register } =
    context;
  const registerCodec = (codec: PluginRegisteredCodec, framing: "modbus-pdu" | "custom-frame") => {
    const extension = declared.protocols.find((p) => p.protocolId === codec.protocolId);
    if (!status.current || status.published || !extension) return denied();
    if (
      framing !== (codec.transport === "modbus" ? "modbus-pdu" : "custom-frame") ||
      (codec.transport !== "modbus" && codec.transport !== "rtu" && codec.transport !== "tcp") ||
      extension.framing !== framing
    ) {
      return fail(
        createMamepError({
          code: "PLUGIN_FRAMING_MISMATCH",
          category: "plugin",
          userMessageKey: "errors.pluginRuntimeNotAvailable",
          technicalMessage: "Codec framing differs from the manifest",
        }),
      );
    }
    for (const table of declared.tables.filter((t) => t.protocolId === codec.protocolId)) {
      const declared = table.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
      const actual = codec.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
      if (
        actual.bits !== declared.bits ||
        actual.stride !== declared.stride ||
        !!actual.containingUnit !== !!declared.containingUnit ||
        JSON.stringify(actual.scalarTypes?.map((o) => o.type)) !==
          JSON.stringify(declared.scalarTypes?.map((o) => o.type))
      ) {
        return fail(
          createMamepError({
            code: "PLUGIN_ADDRESS_LAYOUT_MISMATCH",
            category: "plugin",
            userMessageKey: "errors.pluginRuntimeNotAvailable",
            technicalMessage: "Table and codec address layouts must match",
          }),
        );
      }
    }
    const bound = ownedCodec(pluginId, codec);
    if (!status.published && status.current) {
      if (
        stagedProtocols.has(bound.protocolId) ||
        scope.list().includes(bound.protocolId) ||
        ["rtu", "tcp"].includes(codec.protocolId)
      )
        return conflict(codec.protocolId);
      stagedProtocols.add(bound.protocolId);
    }
    return register(() => {
      const result = scope.register(bound);
      if (result.ok) ids.protocols.add(bound.protocolId);
      return result;
    });
  };
  return registerCodec;
}

export function createScopedRegistries(context: RegistrationScope): PluginSyncRegistries {
  const {
    pluginId,
    host,
    scope,
    declared,
    full,
    denied,
    ids,
    stagedData,
    stagedTransforms,
    stagedAliases,
    stagedProtocols,
    conflict,
    status,
    register,
  } = context;
  const registerCodec = createCodecRegistrar(context);
  return {
    protocol: {
      registerPdu: (codec) => registerCodec(codec, "modbus-pdu"),
      registerFrame: (codec) => registerCodec(codec, "custom-frame"),
      list: () => [...new Set([...scope.list(), ...stagedProtocols])],
    },
    dataType: {
      register: (local, handlers) => {
        if (
          !status.current ||
          status.published ||
          !declared.dataTypes.has(local) ||
          !validPluginUnitCount(handlers.unitCount)
        )
          return denied();
        const id = full(local);
        if (!status.published && status.current) {
          if (host.dataType.get(id) || stagedData.has(id)) return conflict(id);
          stagedData.set(id, handlers);
        }
        return register(() => {
          const result = host.dataType.register(id, handlers);
          if (result.ok) ids.dataTypes.add(id);
          return result;
        });
      },
      get: (id) => stagedData.get(id) ?? host.dataType.get(id),
      list: () => [...host.dataType.list(), ...stagedData.keys()],
    },
    addressTransform: {
      register: (input) => {
        if (
          !status.current ||
          status.published ||
          !declared.transforms.some((t) => t.id === input.id && t.protocol === input.protocol)
        )
          return denied();
        const transform = {
          ...input,
          id: full(input.id),
          protocol: transformProtocol(pluginId, input.protocol),
        };
        if (!status.published && status.current) {
          if (host.addressTransform.get(transform.id) || stagedTransforms.has(transform.id))
            return conflict(transform.id);
          stagedTransforms.set(transform.id, { ...transform, pluginId });
        }
        return register(() => {
          const result = host.addressTransform.register({
            ...transform,
            pluginId,
          });
          if (result.ok) ids.transforms.add(transform.id);
          return result;
        });
      },
      get: (id) => stagedTransforms.get(id) ?? host.addressTransform.get(id),
      list: () => [...host.addressTransform.list(), ...stagedTransforms.values()],
    },
    addressAlias: {
      register: (local, handlers) => {
        if (!status.current || status.published || !declared.aliases.has(local)) return denied();
        const id = full(local);
        if (!status.published && status.current) {
          if (host.addressAlias.get(id) || stagedAliases.has(id)) return conflict(id);
          stagedAliases.set(id, handlers);
        }
        return register(() => {
          const result = host.addressAlias.register(id, handlers);
          if (result.ok) ids.addressAliases.add(id);
          return result;
        });
      },
      get: (id) => stagedAliases.get(id) ?? host.addressAlias.get(id),
      list: () => [...host.addressAlias.list(), ...stagedAliases.keys()],
    },
  };
}
