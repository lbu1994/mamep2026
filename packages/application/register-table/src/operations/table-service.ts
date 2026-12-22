import { guardedRowRequest } from "@mamep2026/communication";
/**
 * 寄存器表应用服务（docs/TECH_DESIGN.md §6.8、docs/AGENTS.md §17/§18）。
 * - 读写编排走统一调度器（session 内部）；
 * - 读取成功后按 Type 强制覆盖单元格文本；读取失败不改变单元格内容；
 * - 写入前按 Type 校验并转换为 16 位原始值；失败保留用户输入；
 * - Address Adjust 在发送前应用，日志记录用户地址与发送地址。
 */
import {
  createEmptyRow,
  declaresScalarType,
  validateWordWriteMask,
  type RegisterAddressLayout,
  isBasicSheetType,
  isBuiltinDataType,
  coreTableTypeMeta,
  type MamepError,
  sheetTypeWritable,
  type SheetType,
  createMamepError,
  type AddressTransform,
  type ReadVerifySettings,
  type RegisterRow,
  type RequestRoute,
  type Result,
} from "@mamep2026/domain";
import { fail } from "@mamep2026/domain";
import {
  WriteVerifyCoordinator,
  type Clock,
  type CommunicationSession,
  type WriteOutcome,
} from "@mamep2026/communication";
import {
  createDataTypeResolver,
  parseCompositeText,
  orderWords,
  orderWord,
  decodeFloatWords,
  isFloatType,
  type DataTypeResolver,
} from "@mamep2026/data-conversion";
import { rowDataTypeError } from "../validation/type-validation";
import { applyAddressTransform } from "../validation/address";
import { applyReadValueToRow, applyReadValuesToRow } from "./row-operations";

export interface TableServiceDeps {
  getSession: () => CommunicationSession | null;
  /**
   * 活动表配置解析出的地址变换：null=不调整；
   * 启用时使用表配置的地址变换。
   */
  getAddressTransform: () => AddressTransform | null;
  /** 时钟（写后回读延迟用）：由调用方注入（测试用 Virtual Clock）。 */
  clock: Clock;
  /**
   * 当前激活的数据类型解析器（每次调用时取值，插件启停后自动生效）。
   * 缺省仅内置；会话宿主装配点必须注入，否则插件类型（含标量表）会被判为无法识别。
   */
  getDataTypeResolver?: () => DataTypeResolver;
  dataTypeResolver?: DataTypeResolver;
}

function notConnectedError() {
  return createMamepError({
    code: "CONNECTION_NOT_CONNECTED",
    category: "connection",
    userMessageKey: "errors.notConnected",
    technicalMessage: "no active connection",
  });
}

function addressEmptyError() {
  return createMamepError({
    code: "REGISTER_ADDRESS_EMPTY",
    category: "validation",
    userMessageKey: "errors.registerAddressEmpty",
    technicalMessage: "register address is empty",
  });
}

/** 模块级缺省解析器（仅内置插件类型由 UI 装配点注入）。 */
const defaultResolver: DataTypeResolver = createDataTypeResolver();

/** Core routes identify their table; plugin routes retain their own type rules. */
function sheetTypeForProtocol(protocol: string): SheetType {
  if (protocol === "rtu" || protocol === "tcp") return "holding-register";
  const basicType = protocol.replace(/^modbus-basic-tables:/, "");
  return isBasicSheetType(basicType) ? basicType : protocol;
}

/** Hosts without a plugin formatter defer availability to the caller's active resolver. */
function serviceRowTypeError(
  sheetType: SheetType,
  row: RegisterRow,
  resolver?: DataTypeResolver,
  layout?: RegisterAddressLayout,
): MamepError | null {
  if (
    layout?.scalarTypes || isBuiltinDataType(row.dataType) ||
    coreTableTypeMeta(sheetType)?.bitValue ||
    resolver !== undefined
  ) {
    return rowDataTypeError(sheetType, row, resolver, layout);
  }
  return row.registerCount === 1
    ? null
    : createMamepError({
        code: "DATA_INVALID_REGISTER_COUNT",
        category: "validation",
        userMessageKey: "errors.dataInvalidRegisterCount",
        technicalMessage: "plugin types require one register",
      });
}

export class RegisterTableService {
  private readonly deps: TableServiceDeps;

  constructor(deps: TableServiceDeps) {
    this.deps = deps;
  }

  /** 取当前激活的数据类型解析器（未注入时为 undefined，回退内置解析器）。 */
  private dataTypeResolver(): DataTypeResolver | undefined {
    return this.deps.getDataTypeResolver?.() ?? this.deps.dataTypeResolver;
  }

  /** 单行读取（多寄存器行一次 FC03 读全部）：校验连接/地址/地址变换后经统一调度器。 */
  async readRow(
    row: RegisterRow,
    route?: RequestRoute,
  ): Promise<Result<number | number[]>> {
    if (!row.definition) return this.performRead(row, route);
    return guardedRowRequest<number | number[]>(row.rowId, false, (guard) =>
      this.performRead(row, route, guard),
    );
  }
  private async performRead(
    row: RegisterRow,
    route?: RequestRoute,
    beforeSend?: () => Result<void>,
  ): Promise<Result<number | number[]>> {
    const session = this.deps.getSession();
    if (session === null) return fail(notConnectedError());
    const address = row.addressValue?.value;
    if (address === undefined) return fail(addressEmptyError());
    const typeError = serviceRowTypeError(
      sheetTypeForProtocol(route?.protocol ?? session.getProtocol()),
      row,
      this.dataTypeResolver(),
      session.addressLayoutForRoute(route),
    );
    if (typeError !== null) return fail(typeError);
    const sent = applyAddressTransform(
      address,
      route?.addressTransform !== undefined
        ? null
        : this.deps.getAddressTransform(),
    );
    if (!sent.ok) return sent;
    if (row.registerCount > 1) {
      const result = await session.readRegisters(
        sent.value,
        row.registerCount,
        {
          source: "manual-read",
          ...(beforeSend && { beforeSend }),
          userAddress: address,
          ...(route !== undefined ? { route } : {}),
        },
      );
      if (result.ok && isFloatType(row.dataType)) {
        const decoded = decodeFloatWords(
          orderWords(result.value, row.dataType, row.definition),
          row.dataType,
        );
        if (!decoded.ok) return decoded;
      }
      return result;
    }
    return session.readRegister(sent.value, {
      source: "manual-read",
      ...(beforeSend && { beforeSend }),
      userAddress: address,
      ...(route !== undefined ? { route } : {}),
    });
  }

  /** 读取成功后应用结果（多寄存器按组合类型格式化）：覆盖单元格文本（单一当前值模型）。 */
  applyReadResult(
    row: RegisterRow,
    raw: number | number[],
    route?: RequestRoute,
  ): Result<RegisterRow> {
    const layout = this.deps.getSession()?.addressLayoutForRoute(route);
    return Array.isArray(raw)
      ? applyReadValuesToRow(row, raw, layout, this.dataTypeResolver())
      : applyReadValueToRow(row, raw, this.dataTypeResolver(), layout);
  }

  /**
   * 单行写入：校验连接/地址/输入值，转 16 位原始值后发送 FC0x10。
   * options.writeVerify：非 off 时经 WriteVerifyCoordinator 组合
   * 「写入 → 可选延迟 → FC03 回读 → 比较」，返回扩展的 WriteOutcome（§18.2）。
   */
  async writeRow(
    row: RegisterRow,
    options: { writeVerify?: ReadVerifySettings } = {},
    route?: RequestRoute,
  ): Promise<Result<WriteOutcome>> {
    if (!row.definition) return this.performWrite(row, options, route);
    return guardedRowRequest<WriteOutcome>(row.rowId, true, (guard) =>
      this.performWrite(row, options, route, guard),
    );
  }
  private async performWrite(
    row: RegisterRow,
    options: { writeVerify?: ReadVerifySettings },
    route?: RequestRoute,
    beforeSend?: () => Result<void>,
  ): Promise<Result<WriteOutcome>> {
    const session = this.deps.getSession();
    if (session === null) return fail(notConnectedError());
    const address = row.addressValue?.value;
    if (address === undefined) return fail(addressEmptyError());
    const sent = applyAddressTransform(
      address,
      route?.addressTransform !== undefined
        ? null
        : this.deps.getAddressTransform(),
    );
    if (!sent.ok) return sent;
    const sheetType = sheetTypeForProtocol(
      route?.protocol ?? session.getProtocol(),
    );
    if (!sheetTypeWritable(sheetType, !!sheetType && session.supportsProtocol(sheetType)))
      return fail(
        createMamepError({
          code: "BASIC_TABLES_READ_ONLY",
          category: "validation",
          userMessageKey: "table.readOnlyTable",
          technicalMessage: "table is read-only",
        }),
      );
    const layout = session.addressLayoutForRoute(route);
    const typeError = serviceRowTypeError(
      sheetType,
      row,
      this.dataTypeResolver(),
      layout,
    );
    if (typeError !== null) return fail(typeError);
    const writeVerify = options.writeVerify;

    if (declaresScalarType(layout, row.dataType)) {
      return this.writeScalar(
        row,
        address,
        sent.value,
        session,
        writeVerify,
        route,
        beforeSend,
      );
    }

    // 多寄存器行：组合值一次 FC0x10 写全部连续寄存器。
    if (row.registerCount > 1) {
      const parsed = parseCompositeText(
        row.cellText,
        row.dataType,
        row.registerCount,
      );
      if (!parsed.ok) return parsed;
      const values = orderWords(parsed.value, row.dataType, row.definition);
      if (writeVerify === undefined || writeVerify.mode === "off") {
        return session.writeRegisters(sent.value, values, {
          source: "manual-write",
          ...(beforeSend && { beforeSend }),
          userAddress: address,
          ...(route !== undefined ? { route } : {}),
        });
      }
      const coordinator = new WriteVerifyCoordinator(session, this.deps.clock);
      return coordinator.writeWithVerifyMany(sent.value, values, writeVerify, {
        ...(beforeSend && { beforeSend }),
        userAddress: address,
        ...(route !== undefined ? { route } : {}),
      });
    }

    const parsed = (this.dataTypeResolver() ?? defaultResolver).parse(
      row.cellText,
      row.dataType,
      address,
    );
    if (!parsed.ok) return parsed;
    const value = orderWord(parsed.value, row.dataType, row.definition);
    const meta = {
      ...(beforeSend && { beforeSend }),
      userAddress: address,
      ...(route !== undefined ? { route } : {}),
    };
    if (writeVerify === undefined || writeVerify.mode === "off") {
      return session.writeRegister(sent.value, value, { ...meta, source: "manual-write" });
    }
    const coordinator = new WriteVerifyCoordinator(session, this.deps.clock);
    return coordinator.writeWithVerify(sent.value, value, writeVerify, meta);
  }

  private async writeScalar(
    row: RegisterRow,
    address: number,
    sentAddress: number,
    session: CommunicationSession,
    writeVerify?: ReadVerifySettings,
    route?: RequestRoute,
    beforeSend?: () => Result<void>,
  ) {
    const parsed = (this.dataTypeResolver() ?? defaultResolver).parseUnits(
      row.cellText,
      row.dataType,
      address,
    );
    if (!parsed.ok) return parsed;
    // 插件掩码交给会话的单寄存器读-改-写路径（仅支持 1 个单元）。
    const mask = parsed.value.writeMask;
    if (mask !== undefined) {
      const error = validateWordWriteMask(
        Array.isArray(mask) && mask.length === 1 ? mask[0] : undefined,
        parsed.value.units.length,
      );
      if (error) return fail(error);
    }
    const meta = {
      ...(beforeSend && { beforeSend }),
      userAddress: address,
      ...(route && { route }),
      ...(mask !== undefined && { wordMask: mask[0] }),
    };
    const coordinator = new WriteVerifyCoordinator(session, this.deps.clock);
    return coordinator.writeWithVerifyMany(
      sentAddress,
      parsed.value.units,
      writeVerify ?? { mode: "off", delayMs: null },
      meta,
    );
  }
  /** 新建空行（供 UI 便捷调用）。 */
  static createRow(): RegisterRow {
    return createEmptyRow();
  }
}
