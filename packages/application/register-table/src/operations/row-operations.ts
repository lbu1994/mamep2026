/**
 * 寄存器行操作（不可变更新，docs/TECH_DESIGN.md §6.8）。
 * 行号只表示表格顺序，不等于寄存器地址；增删移动后自动重排。
 */
import { parseRegisterAddressDraft } from "@mamep2026/data-conversion";
import {
  createEmptyRow,
  declaresScalarType,
  type RegisterAddressLayout,
  createMamepError,
  newRowId,
  RawRegisterValue,
  type RegisterRow,
  type RegisterSheet,
  type Result,
} from "@mamep2026/domain";
import { fail, ok } from "@mamep2026/domain";
import {
  createDataTypeResolver,
  formatRawValues,
  orderWords,
  orderWord,
  formatFloatWords,
  isFloatType,
  isUnixTimestampType,
  formatTimestampWords,
  type DataTypeResolver,
} from "@mamep2026/data-conversion";

/** 模块级缺省解析器（仅内置插件类型由 UI 注入 resolver）。 */
const defaultResolver: DataTypeResolver = createDataTypeResolver();

/** 新行的单元数查询：插件类型按解析器声明，未注册时为 1。 */
function unitCountOf(resolver?: DataTypeResolver): (type: string) => number {
  const resolve = resolver ?? defaultResolver;
  return (type) => resolve.unitCount(type) ?? 1;
}

/** 应用读取成功结果（单寄存器）：按 Type 格式化并强制覆盖单元格（单一当前值模型，§15.1）。 */
export function applyReadValueToRow(
  row: RegisterRow,
  raw: number,
  resolver?: DataTypeResolver,
  layout?: RegisterAddressLayout,
): Result<RegisterRow> {
  if (isFloatType(row.dataType) || isUnixTimestampType(row.dataType)) {
    const formatted = isUnixTimestampType(row.dataType)
      ? formatTimestampWords([raw])
      : formatFloatWords([raw], row.dataType);
    if (!formatted.ok) return formatted;
  }
  if (declaresScalarType(layout, row.dataType)) return applyReadValuesToRow(row, [raw], layout, resolver);
  if (row.dataType === "bool" && raw !== 0 && raw !== 1) {
    return fail(
      createMamepError({
        code: "DATA_INVALID_BOOL",
        category: "validation",
        userMessageKey: "errors.dataInvalidNumber",
        technicalMessage: "bit value must be 0 or 1",
      }),
    );
  }
  const rawValue = RawRegisterValue.create(raw);
  if (!rawValue.ok) return rawValue;
  return ok({
    ...row,
    cellText: (resolver ?? defaultResolver).format(
      orderWord(raw, row.dataType, row.definition),
      row.dataType,
    ),
    registerValues: [rawValue.value],
    updatedAt: Date.now(),
  });
}

/** 应用读取成功结果（多寄存器）：按组合类型格式化并覆盖单元格。
 *  标量行（表声明的插件类型）的单元数必须与解析器声明一致，由插件格式化。 */
export function applyReadValuesToRow(
  row: RegisterRow,
  values: readonly number[],
  layout?: RegisterAddressLayout,
  resolver?: DataTypeResolver,
): Result<RegisterRow> {
  const resolve = resolver ?? defaultResolver;
  const ordered = orderWords(values, row.dataType, row.definition);
  const scalar = declaresScalarType(layout, row.dataType);
  if (scalar && values.length !== (resolve.unitCount(row.dataType) ?? 1)) {
    return fail(
      createMamepError({
        code: "DATA_INVALID_REGISTER_COUNT",
        category: "validation",
        userMessageKey: "errors.dataInvalidNumber",
        technicalMessage: "read width does not match the scalar type",
      }),
    );
  }
  if (isFloatType(row.dataType) || isUnixTimestampType(row.dataType)) {
    if (values.length !== row.registerCount) {
      return fail(
        createMamepError({
          code: "DATA_INVALID_REGISTER_COUNT",
          category: "validation",
          userMessageKey: "errors.dataInvalidNumber",
          technicalMessage: "read width does not match the multi-register row",
        }),
      );
    }
    const formatted = isUnixTimestampType(row.dataType)
      ? formatTimestampWords(ordered)
      : formatFloatWords(ordered, row.dataType);
    if (!formatted.ok) return formatted;
  }
  const registerValues: RawRegisterValue[] = [];
  for (const value of values) {
    const created = RawRegisterValue.create(value);
    if (!created.ok) return created;
    registerValues.push(created.value);
  }
  return ok({
    ...row,
    cellText: scalar
      ? resolve.formatUnits(values, row.dataType, row.addressValue?.value ?? 0)
      : formatRawValues(ordered, row.dataType),
    registerValues,
    updatedAt: Date.now(),
  });
}

export function renumberRows(rows: readonly RegisterRow[]): RegisterRow[] {
  return rows.map((row, index) => ({ ...row, order: index + 1 }));
}

export function addRowAfter(
  sheet: RegisterSheet,
  afterRowId: string,
  resolver?: DataTypeResolver,
): RegisterSheet {
  const index = sheet.rows.findIndex((row) => row.rowId === afterRowId);
  const newRow = createEmptyRow(sheet.type, sheet.addressLayout, unitCountOf(resolver));
  const rows =
    index === -1
      ? [...sheet.rows, newRow]
      : [
          ...sheet.rows.slice(0, index + 1),
          newRow,
          ...sheet.rows.slice(index + 1),
        ];
  return { ...sheet, rows: renumberRows(rows), updatedAt: Date.now() };
}

export function deleteRow(sheet: RegisterSheet, rowId: string): RegisterSheet {
  return {
    ...sheet,
    rows: renumberRows(sheet.rows.filter((row) => row.rowId !== rowId)),
    updatedAt: Date.now(),
  };
}

export function moveRow(
  sheet: RegisterSheet,
  rowId: string,
  direction: "up" | "down",
): RegisterSheet {
  const index = sheet.rows.findIndex((row) => row.rowId === rowId);
  if (index === -1) return sheet;
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= sheet.rows.length) return sheet;
  const rows = [...sheet.rows];
  const moved = rows[index];
  if (moved === undefined) return sheet;
  rows[index] = rows[targetIndex] ?? moved;
  rows[targetIndex] = moved;
  return { ...sheet, rows: renumberRows(rows), updatedAt: Date.now() };
}

export function duplicateRow(
  sheet: RegisterSheet,
  rowId: string,
): RegisterSheet {
  const index = sheet.rows.findIndex((row) => row.rowId === rowId);
  const source = sheet.rows[index];
  if (source === undefined) return sheet;
  const copy: RegisterRow = {
    ...source,
    rowId: newRowId(),
    // 复制行不继承运行时开关与结果值。
    pollingEnabled: false,
    cellText: "",
    registerValues: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const rows = [
    ...sheet.rows.slice(0, index + 1),
    copy,
    ...sheet.rows.slice(index + 1),
  ];
  return { ...sheet, rows: renumberRows(rows), updatedAt: Date.now() };
}

/**
 * 按目标索引移动单行（dnd-kit 拖拽排序用）：语义与 `arrayMove(rows, activeIndex, targetIndex)` 一致——
 * 先移除该行，再插入到目标索引，其余行相应移位；`targetIndex` 越界时钳制到有效范围。
 * 行号自动重排（复用 `renumberRows`），并更新 `updatedAt`。
 * 行不存在或目标索引等于当前位置时为 no-op（原样返回 sheet）。
 */
export function moveRowToIndex(
  sheet: RegisterSheet,
  rowId: string,
  targetIndex: number,
): RegisterSheet {
  const index = sheet.rows.findIndex((row) => row.rowId === rowId);
  if (index === -1) return sheet;
  const lastIndex = sheet.rows.length - 1;
  const clamped = Math.max(0, Math.min(targetIndex, lastIndex));
  if (index === clamped) return sheet;
  const rows = [...sheet.rows];
  const [moved] = rows.splice(index, 1);
  if (moved === undefined) return sheet;
  rows.splice(clamped, 0, moved);
  return { ...sheet, rows: renumberRows(rows), updatedAt: Date.now() };
}

/** 在指定行之前插入空行（不继承字段）；目标行不存在时追加末尾。 */
export function insertRowBefore(
  sheet: RegisterSheet,
  rowId: string,
  resolver?: DataTypeResolver,
): RegisterSheet {
  const index = sheet.rows.findIndex((row) => row.rowId === rowId);
  const newRow = createEmptyRow(sheet.type, sheet.addressLayout, unitCountOf(resolver));
  const rows =
    index === -1
      ? [...sheet.rows, newRow]
      : [...sheet.rows.slice(0, index), newRow, ...sheet.rows.slice(index)];
  return { ...sheet, rows: renumberRows(rows), updatedAt: Date.now() };
}

/**
 * 批量移动：把选中行作为有序集合整体上/下移一个位置（与最近的非选中行交换），
 * 保持选中行之间的相对顺序；边界或全选时为 no-op。
 */
export function moveRows(
  sheet: RegisterSheet,
  rowIds: readonly string[],
  direction: "up" | "down",
): RegisterSheet {
  const idSet = new Set(rowIds);
  const rows = [...sheet.rows];
  if (direction === "up") {
    for (let i = 0; i < rows.length; i += 1) {
      const current = rows[i];
      if (current !== undefined && idSet.has(current.rowId) && i > 0) {
        const above = rows[i - 1];
        if (above !== undefined && !idSet.has(above.rowId)) {
          rows[i] = above;
          rows[i - 1] = current;
        }
      }
    }
  } else {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const current = rows[i];
      if (
        current !== undefined &&
        idSet.has(current.rowId) &&
        i < rows.length - 1
      ) {
        const below = rows[i + 1];
        if (below !== undefined && !idSet.has(below.rowId)) {
          rows[i] = below;
          rows[i + 1] = current;
        }
      }
    }
  }
  return { ...sheet, rows: renumberRows(rows), updatedAt: Date.now() };
}

/** 批量删除行并重编号。 */
export function deleteRows(
  sheet: RegisterSheet,
  rowIds: readonly string[],
): RegisterSheet {
  const idSet = new Set(rowIds);
  return {
    ...sheet,
    rows: renumberRows(sheet.rows.filter((row) => !idSet.has(row.rowId))),
    updatedAt: Date.now(),
  };
}

/** 稳定排序真实行。数字地址按起点比较，非法草稿和空白行分别排在后面。 */
export function sortRowsByAddress(
  sheet: RegisterSheet,
  descending: boolean,
): RegisterSheet {
  const ranked = sheet.rows.map((row) => {
    const [first = ""] = row.addressDraft.split("-", 1);
    const parsed = parseRegisterAddressDraft(first, sheet.registerRadix, sheet.addressLayout);
    const start = parsed.ok ? parsed.value?.value : undefined;
    const group = start !== undefined ? 0 : row.addressDraft.trim() ? 1 : 2;
    return { row, start, group };
  });
  ranked.sort(
    (a, b) =>
      a.group - b.group ||
      (descending ? -1 : 1) * ((a.start ?? 0) - (b.start ?? 0)),
  );
  if (ranked.every(({ row }, index) => row === sheet.rows[index])) return sheet;
  return {
    ...sheet,
    rows: renumberRows(ranked.map(({ row }) => row)),
    updatedAt: Date.now(),
  };
}
