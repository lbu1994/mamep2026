import {
  contributionId,
  isBuiltinDataType,
  type RegisterAddressLayout,
} from "@mamep2026/domain";
import {
  contributionSchemas,
  ADDRESS_TRANSFORM_CONTRIBUTION_SCHEMA,
  DATA_TYPE_CONTRIBUTION_SCHEMA,
  TABLE_TYPE_CONTRIBUTION_SCHEMA,
  PROTOCOL_EXTENSION_CONTRIBUTION_SCHEMA,
} from "../contributions/builtin-contribution-points";
import type { PluginManifest } from "../manifest/manifest";
import type { PluginRegisteredCodec } from "../runtime/lifecycle";

export function declarations(manifest: PluginManifest) {
  const c = manifest.contributes;
  const protocols =
    contributionSchemas.protocols.safeParse(c.protocols).data ?? [];
  const parsedTables = contributionSchemas.tableTypes.safeParse(c.tableTypes);
  const tables = parsedTables.data ?? [];
  const transforms =
    contributionSchemas.addressTransforms.safeParse(c.addressTransforms).data ??
    [];
  const types = contributionSchemas.dataTypes.safeParse(c.dataTypes).data ?? [];
  const dataTypes = new Set([
    ...types.map((t) => t.id),
    ...tables.flatMap(
      (t) => t.addressLayout?.scalarTypes?.map((o) => o.type) ?? [],
    ),
  ]);
  const aliases = new Set(
    tables.flatMap((t) => (t.addressAlias ? [t.addressAlias.id] : [])),
  );
  return {
    protocols,
    tables,
    validTables: parsedTables.success,
    transforms,
    dataTypes,
    aliases,
  };
}

function resolveLayout(
  owner: string,
  layout: RegisterAddressLayout,
): RegisterAddressLayout {
  const local = layout.defaultDataType;
  return {
    ...layout,
    ...(local && !isBuiltinDataType(local)
      ? { defaultDataType: contributionId(owner, local) }
      : {}),
    ...(layout.scalarTypes
      ? {
          scalarTypes: layout.scalarTypes.map((o) => ({
            ...o,
            type: contributionId(owner, o.type),
          })),
        }
      : {}),
  };
}

/** 连接类型由核心保留，其余变换引用本插件的协议。 */
export function transformProtocol(owner: string, protocol: string): string {
  return protocol === "rtu" || protocol === "tcp"
    ? protocol
    : contributionId(owner, protocol);
}

// 清单保持原样，只有验证后的宿主视图使用完整 ID。
export function resolvePayload(
  owner: string,
  point: string,
  payload: unknown,
): unknown {
  const full = (id: string) => contributionId(owner, id);
  switch (point) {
    case "protocols": {
      const item = PROTOCOL_EXTENSION_CONTRIBUTION_SCHEMA.parse(payload);
      return { ...item, protocolId: full(item.protocolId) };
    }
    case "tableTypes": {
      const item = TABLE_TYPE_CONTRIBUTION_SCHEMA.parse(payload);
      return {
        ...item,
        protocolId: full(item.protocolId),
        ...(item.addressAlias
          ? {
              addressAlias: {
                ...item.addressAlias,
                id: full(item.addressAlias.id),
              },
            }
          : {}),
        ...(item.addressLayout
          ? { addressLayout: resolveLayout(owner, item.addressLayout) }
          : {}),
      };
    }
    case "dataTypes": {
      const item = DATA_TYPE_CONTRIBUTION_SCHEMA.parse(payload);
      return { ...item, id: full(item.id) };
    }
    case "addressTransforms": {
      const item = ADDRESS_TRANSFORM_CONTRIBUTION_SCHEMA.parse(payload);
      return {
        ...item,
        id: full(item.id),
        protocol: transformProtocol(owner, item.protocol),
      };
    }
    default:
      return payload;
  }
}

// 保留类实例的方法接收者，不能用对象展开复制原型方法。
export function ownedCodec(
  owner: string,
  codec: PluginRegisteredCodec,
): PluginRegisteredCodec {
  const common = {
    protocolId: contributionId(owner, codec.protocolId),
    ...(codec.addressLayout
      ? { addressLayout: resolveLayout(owner, codec.addressLayout) }
      : {}),
    ...(codec.maxRead !== undefined ? { maxRead: codec.maxRead } : {}),
    ...(codec.maxWrite !== undefined ? { maxWrite: codec.maxWrite } : {}),
    ...(codec.mapException
      ? { mapException: codec.mapException.bind(codec) }
      : {}),
    encodeRead: codec.encodeRead.bind(codec),
    encodeWrite: codec.encodeWrite.bind(codec),
    decodeResponse: codec.decodeResponse.bind(codec),
  };
  return codec.transport === "modbus"
    ? {
        ...common,
        transport: codec.transport,
        responseLength: codec.responseLength.bind(codec),
      }
    : {
        ...common,
        transport: codec.transport,
        parserFactory: codec.parserFactory.bind(codec),
        expectedLength: codec.expectedLength.bind(codec),
      };
}
