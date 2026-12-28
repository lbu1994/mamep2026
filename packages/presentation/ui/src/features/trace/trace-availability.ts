import { rowDataTypeError } from "@mamep2026/register-table";
import type { DataTypeResolver } from "@mamep2026/data-conversion";
import type { RegisterRow, RegisterSheet, TraceChannelProfile } from "@mamep2026/domain";
import { isFloatType, isUnixTimestampType, isValidRegisterCount } from "@mamep2026/data-conversion";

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

export const CHANNEL_LIMIT = 32;
export function available(sheet: RegisterSheet, row: RegisterRow, resolver: DataTypeResolver) {
  return (
    row.addressValue !== null &&
    row.dataType !== "string" &&
    row.registerCount <= 125 &&
    !traceUnavailableReason(row) &&
    !rowDataTypeError(sheet.type, row, resolver, sheet.addressLayout)
  );
}
export function matches(channel: TraceChannelProfile, row: RegisterRow | undefined) {
  return (
    row?.addressValue?.value === channel.address &&
    row.registerCount === channel.quantity &&
    row.dataType === channel.type &&
    row.definition?.wordOrder === channel.order?.wordOrder &&
    row.definition?.byteOrder === channel.order?.byteOrder
  );
}

export function alreadyAdded(channels: readonly TraceChannelProfile[], row: RegisterRow) {
  return channels.some((c) => c.rowId === row.rowId && matches(c, row));
}
