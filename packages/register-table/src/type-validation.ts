import {
  createMamepError,
  isTableDataTypeSupported,
  isBuiltinDataType,
  type MamepError,
  type RegisterRow,
  type SheetType,
} from "@mamep2026/domain";
import {
  createDataTypeResolver,
  type DataTypeResolver,
} from "@mamep2026/data-conversion";

const builtinResolver = createDataTypeResolver();

/** Validate a row type against its table, registered formatter and word count. */
export function rowDataTypeError(
  sheetType: SheetType,
  row: Pick<RegisterRow, "dataType" | "registerCount"> &
    Partial<Pick<RegisterRow, "registers">>,
  resolver: DataTypeResolver = builtinResolver,
): MamepError | null {
  if (!isTableDataTypeSupported(sheetType, row.dataType)) {
    return typeError(
      "DATA_TYPE_TABLE_MISMATCH",
      "errors.dataTypeTableMismatch",
    );
  }
  if (!resolver.isKnown(row.dataType)) {
    return typeError("DATA_UNSUPPORTED_TYPE", "errors.dataTypeUnavailable");
  }
  if (!resolver.isValidRegisterCount(row.dataType, row.registerCount)) {
    return typeError(
      "DATA_INVALID_REGISTER_COUNT",
      "errors.dataInvalidRegisterCount",
    );
  }
  if (
    row.registerCount > 1 &&
    row.registers?.some(
      (child) =>
        !isBuiltinDataType(child.dataType) ||
        !isTableDataTypeSupported(sheetType, child.dataType) ||
        !resolver.isValidRegisterCount(child.dataType, 1),
    )
  ) {
    return typeError("DATA_INVALID_CHILD_TYPE", "errors.dataInvalidChildType");
  }
  return null;
}

function typeError(code: string, userMessageKey: string): MamepError {
  return createMamepError({
    code,
    category: "validation",
    userMessageKey,
    technicalMessage: code,
  });
}
