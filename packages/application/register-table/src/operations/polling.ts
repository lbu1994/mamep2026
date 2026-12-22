/**
 * 轮询纯函数（docs/TECH_DESIGN.md §13、docs/AGENTS.md §17/§12.5）。
 * - 轮询目标：仅含 WP 开关且地址合法的行；表级地址变换启用时发送地址 = 变换 apply
 *   ，缺失或无效的变换阻止发包；
 * - 结果应用：generation 校验（结果地址必须仍是该行当前的轮询发送地址，避免旧地址迟到结果覆盖）；
 *   全表读取结果（address = 0）不参与轮询 generation 校验。
 * - 每表独立应用各自 addressTransform 配置（非活动表轮询同样按各行所属 sheet 配置）。
 * 本模块为纯函数，供 Application/Host 消费，不触碰 React 或平台 API。
 */
import { basicTablesProtocolId, isCoreSheetType } from "@mamep2026/domain";
import type {
  AddressTransform,
  PollResultContext,
  RegisterRow,
  RegisterSheet,
  RequestRoute,
} from "@mamep2026/domain";
import {
  orderWord,
  isFloatType,
  isUnixTimestampType,
  type DataTypeResolver,
  createDataTypeResolver,
} from "@mamep2026/data-conversion";
import { rowDataTypeError } from "../validation/type-validation";
import { applyAddressTransform, resolveSheetAddressTransform } from "../validation/address";
import { applyReadValueToRow, applyReadValuesToRow } from "./row-operations";

const defaultResolver = createDataTypeResolver();

export interface PollingTarget {
  key: string;
  rowFormat?: string | undefined;
  /** 行所属表；结果回写时用于拒绝切表/重绑后的旧响应。 */
  sheetId: string;
  address: number;
  /** 覆盖的连续寄存器数：缺省/1=单寄存器。 */
  quantity?: number;
  /** 由所属表创建的路由快照。 */
  route: RequestRoute;
}

/** 解析表级地址变换：启用时返回变换；未配置/关闭/未知 id 返回 null。 */
function sheetTransform(
  sheet: Pick<RegisterSheet, "addressTransform">,
  resolve?: (transformId: string) => AddressTransform | null,
): AddressTransform | null {
  return resolveSheetAddressTransform(sheet.addressTransform, resolve);
}

/** 从工作区表格构建轮询目标（表级地址变换已应用到发送地址）。 */
export function buildPollingTargets(
  sheets: readonly RegisterSheet[],
  options?: {
    dataTypeResolver?: DataTypeResolver;
    resolveAddressTransform?: (id: string) => AddressTransform | null;
    resolveProtocol?: (sheetType: string) => string;
    resolveRoute?: (sheet: RegisterSheet) => RequestRoute;
  },
): PollingTarget[] {
  const resolve = options?.resolveAddressTransform;
  const resolveProtocol =
    options?.resolveProtocol ??
    ((type: string) =>
      !isCoreSheetType(type)
        ? ""
        : type === "holding-register"
          ? "rtu"
          : basicTablesProtocolId(type));
  const targets: PollingTarget[] = [];
  for (const sheet of sheets) {
    const route = options?.resolveRoute?.(sheet);
    const protocol = route?.protocol ?? resolveProtocol(sheet.type);
    if (!protocol) continue;
    const transform =
      route?.addressTransform !== undefined
        ? null
        : sheetTransform(sheet, resolve);
    if (
      route?.addressTransform === undefined &&
      sheet.addressTransform?.enabled &&
      !transform
    )
      continue;
    for (const row of sheet.rows) {
      if (!row.pollingEnabled) continue;
      if (rowDataTypeError(sheet.type, row, options?.dataTypeResolver, sheet.addressLayout) !== null)
        continue;
      const address = row.addressValue?.value;
      if (address === undefined) continue;
      const sent = applyAddressTransform(
        address,
        transform,
        sheet.addressTransform?.parameters,
      );
      if (!sent.ok) continue;
      targets.push({
        key: row.rowId,
        ...rowFormatContext(row),
        sheetId: sheet.sheetId,
        address: sent.value,
        // 多寄存器行：一次 FC03 轮询全部连续寄存器。
        quantity: row.registerCount,
        route: route ?? {
          unitAddress: sheet.slaveAddress,
          protocol,
        },
      });
    }
  }
  return targets;
}

/** 结果对应的请求地址是否仍是该行当前轮询发送地址（generation 失效检测，按行所属表变换）。 */
export function pollResultAddressMatches(
  row: RegisterRow,
  sheet: Pick<RegisterSheet, "addressTransform">,
  address: number,
  resolve?: (transformId: string) => AddressTransform | null,
): boolean {
  const rowAddress = row.addressValue?.value;
  if (rowAddress === undefined) return false;
  const transform = sheetTransform(sheet, resolve);
  if (sheet.addressTransform?.enabled && !transform) return false;
  const sent = applyAddressTransform(
    rowAddress,
    transform,
    sheet.addressTransform?.parameters,
  );
  if (!sent.ok) return false;
  return address === sent.value;
}

/**
 * 校验结果仍指向当前工作区中同一个表的同一行。
 *
 * route 必须等于该表当前配置（Unit ID + 协议）；sheetId 防止行重绑到其他表后
 * 仍按全局 rowId 回写。resolveProtocol 缺省时只校验 Unit ID，生产装配必须提供。
 */
export function pollResultTargetMatches(
  sheets: readonly RegisterSheet[],
  event: Pick<
    PollResultContext,
    "key" | "sheetId" | "address" | "route" | "rowFormat"
  >,
  options?: {
    resolveAddressTransform?: (id: string) => AddressTransform | null;
    resolveProtocol?: (sheetType: string) => string;
  },
): boolean {
  const sheet = sheets.find((candidate) => candidate.sheetId === event.sheetId);
  if (sheet === undefined) return false;
  const row = sheet.rows.find((candidate) => candidate.rowId === event.key);
  if (row === undefined) return false;
  if (
    event.rowFormat !== undefined &&
    event.rowFormat !== rowFormatContext(row).rowFormat
  )
    return false;
  if (event.route.unitAddress !== sheet.slaveAddress) return false;
  if (
    event.route.addressTransform !== undefined &&
    JSON.stringify(event.route.addressTransform) !==
      JSON.stringify(sheet.addressTransform)
  )
    return false;
  if (
    options?.resolveProtocol !== undefined &&
    event.route.protocol !== options.resolveProtocol(sheet.type)
  ) {
    return false;
  }
  if (event.route.addressTransform !== undefined)
    return row.addressValue?.value === event.address;
  return pollResultAddressMatches(
    row,
    sheet,
    event.address,
    options?.resolveAddressTransform,
  );
}

/**
 * 应用轮询/全表读取结果：定位行 → generation 校验 → 按 Type 格式化并更新原始值。
 * 行不存在或地址已失效时返回 null（调用方忽略）。
 * 性能优化：设备值未变化（registerValues 相同）且显示文本与当前 Type 格式化一致时，
 * 返回原行引用——调用方（store.updateRow）据此短路，不重建 rows/sheet/workspace，
 * 避免高频轮询触发无谓的重渲染、自动保存与轮询目标重建。
 */
export function applyPollResult(
  sheets: readonly RegisterSheet[],
  event: Pick<
    PollResultContext,
    "key" | "sheetId" | "address" | "route" | "rowFormat"
  >,
  raw: number | number[],
  options?: {
    dataTypeResolver?: DataTypeResolver;
    resolveAddressTransform?: (id: string) => AddressTransform | null;
    resolveProtocol?: (sheetType: string) => string;
  },
): RegisterRow | null {
  if (!pollResultTargetMatches(sheets, event, options)) return null;
  for (const sheet of sheets) {
    if (sheet.sheetId !== event.sheetId) continue;
    const row = sheet.rows.find((candidate) => candidate.rowId === event.key);
    if (row === undefined) continue;
    if (rowDataTypeError(sheet.type, row, options?.dataTypeResolver, sheet.addressLayout) !== null)
      return null;
    if (
      (isFloatType(row.dataType) || isUnixTimestampType(row.dataType)) &&
      !Array.isArray(raw)
    )
      return null;
    // 多寄存器行：一次请求读回 values[]，按组合类型格式化。
    if (Array.isArray(raw)) {
      const applied = applyReadValuesToRow(row, raw, sheet.addressLayout, options?.dataTypeResolver);
      return applied.ok ? applied.value : null;
    }
    if (
      !sheet.addressLayout?.scalarTypes && row.registerValues !== null &&
      row.registerValues[0]?.value === raw &&
      row.cellText ===
        (options?.dataTypeResolver ?? defaultResolver).format(
          orderWord(raw, row.dataType, row.definition),
          row.dataType,
        )
    ) {
      return row;
    }
    const applied = applyReadValueToRow(row, raw, options?.dataTypeResolver, sheet.addressLayout);
    return applied.ok ? applied.value : null;
  }
  return null;
}

export function rowFormatContext(row: RegisterRow): { rowFormat?: string } {
  if (!row.definition) return {};
  return {
    rowFormat: JSON.stringify([
      row.registerCount,
      row.dataType,
      row.definition.byteOrder,
      row.definition.wordOrder,
    ]),
  };
}
