import type { RegisterRow } from "@mamep2026/domain";
import {
  isFloatType,
  isUnixTimestampType,
  isValidRegisterCount,
} from "@mamep2026/data-conversion";

/** Return the reason a row cannot create a new Trace window. */
export function traceUnavailableReason(
  row: Pick<RegisterRow, "dataType" | "registerCount">,
): "table.traceStringUnsupported" | "table.traceRegisterCountInvalid" | null {
  if (row.registerCount > 1 && row.dataType === "string") {
    return "table.traceStringUnsupported";
  }
  if (
    (isFloatType(row.dataType) || isUnixTimestampType(row.dataType)) &&
    !isValidRegisterCount(row.dataType, row.registerCount)
  ) {
    return "table.traceRegisterCountInvalid";
  }
  return null;
}
