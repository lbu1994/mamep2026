/**
 * 数据类型注册表。
 *
 * dataType 贡献点 payload 为声明式数据（id/titleKey，可 JSON 序列化）；
 * `parse`/`format` 是函数，不能进 payload，由插件 `activate` 时经本注册表注册
 * （仿 AddressTransformRegistry 模式）。
 *
 * 插件类型可占多个单元（`unitCount`）：单元的宽度由插件的表布局决定
 * （字节表为 8 位，字表为 16 位），宿主只按数量搬运，不解释数值含义。
 */
import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";

/** 一个值占用的单元数上限（与单次寄存器读写上限一致）。 */
export const PLUGIN_DATA_TYPE_MAX_UNITS = 120;

/** 解析/格式化时的上下文：行的起始地址。 */
export interface PluginDataTypeContext {
  readonly address: number;
}

/** 解析结果：待写入的单元值，以及可选的每单元写入掩码（只改掩码为 1 的位）。 */
export interface PluginDataTypeParsed {
  readonly units: number[];
  readonly writeMask?: number[];
}

/** 插件数据类型运行时处理函数。 */
export interface PluginDataTypeHandlers {
  /** 一个值占用的单元数（整数，1..120）。 */
  readonly unitCount: number;
  /** 解析单元格文本；`units.length` 必须等于 `unitCount`。 */
  parse(
    text: string,
    context: PluginDataTypeContext,
  ): Result<PluginDataTypeParsed>;
  /** 格式化读取到的单元值（长度等于 `unitCount`）为单元格显示文本。 */
  format(units: readonly number[], context: PluginDataTypeContext): string;
}

export interface DataTypeRegistry {
  /** 注册运行时处理函数；同 id 重复注册返回错误（不覆盖）。 */
  register(id: string, handlers: PluginDataTypeHandlers): Result<void>;
  /** 按 id 取处理函数；未注册返回 undefined。 */
  get(id: string): PluginDataTypeHandlers | undefined;
  /** 全部已注册插件类型 id（注册顺序）。 */
  list(): string[];
}

/** 建注册表（Map 存储，注册顺序保留）。 */
export function createDataTypeRegistry(): DataTypeRegistry & {
  remove(id: string): void;
} {
  const types = new Map<string, PluginDataTypeHandlers>();
  return {
    register(id, handlers) {
      if (
        !Number.isInteger(handlers.unitCount) ||
        handlers.unitCount < 1 ||
        handlers.unitCount > PLUGIN_DATA_TYPE_MAX_UNITS
      ) {
        return fail(
          createMamepError({
            code: "PLUGIN_DATA_TYPE_INVALID_UNIT_COUNT",
            category: "plugin",
            severity: "error",
            retryable: false,
            userMessageKey: "errors.internal",
            technicalMessage: `invalid unitCount for ${id}: ${String(handlers.unitCount)}`,
          }),
        );
      }
      if (types.has(id)) {
        return fail(
          createMamepError({
            code: "PLUGIN_DATA_TYPE_ALREADY_REGISTERED",
            category: "plugin",
            severity: "error",
            retryable: false,
            userMessageKey: "plugins.dataTypeAlreadyRegistered",
            technicalMessage: `data type already registered: ${id}`,
          }),
        );
      }
      types.set(id, handlers);
      return ok(undefined);
    },
    remove(id) {
      types.delete(id);
    },
    get(id) {
      return types.get(id);
    },
    list() {
      return Array.from(types.keys());
    },
  };
}
