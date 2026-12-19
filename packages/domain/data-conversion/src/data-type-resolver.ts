/**
 * 数据类型解析器：内置类型 + 插件类型。
 *
 * 内置类型复用 data-types.ts / multi-register.ts。插件类型由插件 `activate` 经 `register`
 * 注入（函数不进贡献点 payload）。插件类型可占多个单元（`unitCount`）：宿主只按数量搬运
 * 单元值，解析与格式化由插件完成。register-table / ui 的单元格解析、读取格式化、寄存器数
 * 校验经本解析器转发（缺省 = 仅内置）。
 */
import {
  createMamepError,
  fail,
  isBuiltinDataType,
  validPluginUnitCount,
  validPluginUnits,
  ok,
  type Result,
} from "@mamep2026/domain";
import { formatRawValue, parseCellText } from "./data-types";
import { allowedRegisterCounts, isValidRegisterCount } from "./multi-register";

/** 解析/格式化上下文：行的起始地址。 */
export interface PluginDataTypeContext {
  readonly address: number;
}

/** 解析结果：待写入的单元值，及可选的每单元写入掩码（只改掩码为 1 的位）。 */
export interface PluginDataTypeParsed {
  readonly units: number[];
  readonly writeMask?: number[];
}

/** 插件数据类型处理函数（与 plugin-api 的契约结构相同）。 */
export interface PluginDataTypeHandlers {
  /** 一个值占用的单元数（整数，1..120）。 */
  readonly unitCount: number;
  parse(
    text: string,
    context: PluginDataTypeContext,
  ): Result<PluginDataTypeParsed>;
  format(units: readonly number[], context: PluginDataTypeContext): string;
}

export interface DataTypeResolver {
  /** 解析单值文本（内置类型，或单单元插件类型）为 16 位原始值。 */
  parse(text: string, type: string, address?: number): Result<number>;
  /** 格式化单值（内置类型，或单单元插件类型）；未注册插件类型回退 hex。 */
  format(raw: number, type: string, address?: number): string;
  /** 解析单元格文本为待写单元值与掩码（内置与插件类型）。 */
  parseUnits(
    text: string,
    type: string,
    address: number,
  ): Result<PluginDataTypeParsed>;
  /** 格式化读取到的单元值（内置与插件类型）。 */
  formatUnits(units: readonly number[], type: string, address: number): string;
  /** 插件类型占用的单元数；内置类型或未注册返回 null。 */
  unitCount(type: string): number | null;
  /** 类型允许的寄存器数（插件类型为 [unitCount]）。 */
  registerCounts(type: string): readonly number[] | "any";
  /** 校验范围长度 × 类型合法集。 */
  isValidRegisterCount(type: string, count: number): boolean;
  /** 类型是否已知（内置或已注册插件）。 */
  isKnown(type: string): boolean;
  /** 注销插件类型处理函数。 */
  remove(id: string): void;
  /** 注册插件类型处理函数；同 id 重复注册返回错误（不覆盖）。 */
  register(type: string, handlers: PluginDataTypeHandlers): Result<void>;
  /**
   * 取已注册插件类型处理函数：使本解析器结构上满足 plugin-api
   * 的 DataTypeRegistry（插件 `ctx.registries.dataType` 直接以此为注册面）。
   */
  get(type: string): PluginDataTypeHandlers | undefined;
  /** 全部已注册插件类型 id。 */
  list(): string[];
}

/** Limit runtime lookups to builtins and the currently active plugin contributions. */
export function restrictDataTypeResolver(
  resolver: DataTypeResolver,
  activeIds: readonly string[],
): DataTypeResolver {
  const active = new Set(activeIds);
  const isKnown = (type: string): boolean =>
    isBuiltinDataType(type) || (active.has(type) && resolver.isKnown(type));
  return {
    ...resolver,
    isKnown,
    list: () => resolver.list().filter((type) => active.has(type)),
    get: (type) => (isKnown(type) ? resolver.get(type) : undefined),
    unitCount: (type) => (isKnown(type) ? resolver.unitCount(type) : null),
    parse: (text, type, address) =>
      isKnown(type)
        ? resolver.parse(text, type, address)
        : fail(unsupportedTypeError(type)),
    format: (raw, type, address) =>
      isKnown(type)
        ? resolver.format(raw, type, address)
        : formatRawValue(raw, "hex"),
    parseUnits: (text, type, address) =>
      isKnown(type)
        ? resolver.parseUnits(text, type, address)
        : fail(unsupportedTypeError(type)),
    formatUnits: (units, type, address) =>
      isKnown(type)
        ? resolver.formatUnits(units, type, address)
        : units.map((unit) => formatRawValue(unit, "hex")).join(" "),
  };
}

function unsupportedTypeError(type: string) {
  return createMamepError({
    code: "DATA_UNSUPPORTED_TYPE",
    category: "validation",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.internal",
    technicalMessage: `unsupported data type: ${type}`,
  });
}

function alreadyRegisteredError(type: string) {
  return createMamepError({
    code: "PLUGIN_DATA_TYPE_ALREADY_REGISTERED",
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "plugins.dataTypeAlreadyRegistered",
    technicalMessage: `data type already registered: ${type}`,
  });
}

function unitCountMismatchError(
  type: string,
  expected: number,
  actual: number,
) {
  return createMamepError({
    code: "DATA_INVALID_REGISTER_COUNT",
    category: "validation",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.dataInvalidNumber",
    technicalMessage: `${type} expects ${expected} units, got ${actual}`,
  });
}

/** 建解析器（内置 + 插件注册，Map 存储保留注册顺序）。 */
export function createDataTypeResolver(): DataTypeResolver {
  const plugins = new Map<string, PluginDataTypeHandlers>();
  const pluginUnitCount = (type: string): number =>
    plugins.get(type)?.unitCount ?? 1;

  const parseUnits = (
    text: string,
    type: string,
    address: number,
  ): Result<PluginDataTypeParsed> => {
    if (isBuiltinDataType(type)) {
      const parsed = parseCellText(text, type);
      return parsed.ok ? ok({ units: [parsed.value] }) : parsed;
    }
    const handlers = plugins.get(type);
    if (handlers === undefined) return fail(unsupportedTypeError(type));
    const parsed = handlers.parse(text, { address });
    if (!parsed.ok) return parsed;
    if (
      Array.isArray(parsed.value?.units) &&
      parsed.value.units.length !== handlers.unitCount
    )
      return fail(
        unitCountMismatchError(
          type,
          handlers.unitCount,
          parsed.value.units.length,
        ),
      );
    if (
      !validPluginUnits(parsed.value?.units, handlers.unitCount) ||
      (parsed.value.writeMask !== undefined &&
        !validPluginUnits(parsed.value.writeMask, handlers.unitCount))
    )
      return fail(
        createMamepError({
          code: "PLUGIN_DATA_TYPE_INVALID_UNITS",
          category: "validation",
          userMessageKey: "errors.internal",
          technicalMessage: `Invalid units or write mask for ${type}`,
        }),
      );
    return parsed;
  };

  const formatUnits = (
    units: readonly number[],
    type: string,
    address: number,
  ): string => {
    if (isBuiltinDataType(type)) return formatRawValue(units[0] ?? 0, type);
    const handlers = plugins.get(type);
    if (handlers === undefined)
      return units.map((unit) => formatRawValue(unit, "hex")).join(" ");
    return handlers.format(units, { address });
  };

  return {
    parse(text, type, address = 0) {
      if (isBuiltinDataType(type)) return parseCellText(text, type);
      const parsed = parseUnits(text, type, address);
      if (!parsed.ok) return parsed;
      const [raw] = parsed.value.units;
      if (parsed.value.units.length !== 1 || raw === undefined)
        return fail(unitCountMismatchError(type, 1, parsed.value.units.length));
      return ok(raw);
    },
    format(raw, type, address = 0) {
      if (isBuiltinDataType(type)) return formatRawValue(raw, type);
      if (!plugins.has(type)) return formatRawValue(raw, "hex");
      return formatUnits([raw], type, address);
    },
    parseUnits,
    formatUnits,
    unitCount(type) {
      if (isBuiltinDataType(type)) return null;
      return plugins.get(type)?.unitCount ?? null;
    },
    registerCounts(type) {
      if (isBuiltinDataType(type)) return allowedRegisterCounts(type);
      return [pluginUnitCount(type)];
    },
    isValidRegisterCount(type, count) {
      if (isBuiltinDataType(type)) return isValidRegisterCount(type, count);
      return count === pluginUnitCount(type);
    },
    isKnown(type) {
      return isBuiltinDataType(type) || plugins.has(type);
    },
    remove(id) {
      plugins.delete(id);
    },
    register(type, handlers) {
      if (!validPluginUnitCount(handlers.unitCount))
        return fail(
          createMamepError({
            code: "PLUGIN_DATA_TYPE_INVALID_UNIT_COUNT",
            category: "plugin",
            userMessageKey: "errors.internal",
            technicalMessage: `Invalid unitCount for ${type}`,
          }),
        );
      if (isBuiltinDataType(type) || plugins.has(type))
        return fail(alreadyRegisteredError(type));
      plugins.set(type, handlers);
      return ok(undefined);
    },
    get(type) {
      return plugins.get(type);
    },
    list() {
      return Array.from(plugins.keys());
    },
  };
}
