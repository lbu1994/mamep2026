import {
  basicTablesProtocolId,
  BASIC_SHEET_TYPE_IDS,
  createMamepError,
  fail,
  ok,
  type BasicSheetType,
  type Result,
} from "@mamep2026/domain";
import {
  decodeResponsePdu, encodeReadPdu, encodeWritePdu,
  expectedResponseLength,
  FUNCTION_READ_COILS,
  FUNCTION_READ_DISCRETE_INPUTS,
  FUNCTION_READ_INPUT_REGISTERS,
  FUNCTION_WRITE_MULTIPLE_COILS,
  MAX_READ_BITS_QUANTITY,
  MAX_READ_QUANTITY,
  MAX_WRITE_COILS_QUANTITY,
} from "@mamep2026/protocol-modbus";
import type {
  CodecDecodedResponse,
  CodecExpect,
  CodecReadRequest,
  CodecRegistry,
  CodecWriteRequest,
  ModbusPduCodec,
} from "./codec";

/** 表类型 → 读期望 kind（仅读类）。 */
type BasicReadKind =
  "read-coils" | "read-discrete-inputs" | "read-input-registers";

function readKindFor(tableType: BasicSheetType): BasicReadKind {
  switch (tableType) {
    case "coil":
      return "read-coils";
    case "discrete-input":
      return "read-discrete-inputs";
    case "input-register":
      return "read-input-registers";
  }
}

/** 表类型 → 读功能码。 */
function readFunctionFor(tableType: BasicSheetType): number {
  switch (tableType) {
    case "coil":
      return FUNCTION_READ_COILS;
    case "discrete-input":
      return FUNCTION_READ_DISCRETE_INPUTS;
    case "input-register":
      return FUNCTION_READ_INPUT_REGISTERS;
  }
}

export class BasicTablesCodec implements ModbusPduCodec {
  readonly transport = "modbus";
  readonly protocolId: string;
  readonly tableType: BasicSheetType;
  readonly maxRead: number;
  readonly maxWrite: number;
  readonly readFunction: number;
  readonly writeFunction = FUNCTION_WRITE_MULTIPLE_COILS;

  constructor(tableType: BasicSheetType) {
    this.tableType = tableType;
    this.protocolId = basicTablesProtocolId(tableType);
    this.maxRead =
      tableType === "input-register"
        ? MAX_READ_QUANTITY
        : MAX_READ_BITS_QUANTITY;
    this.maxWrite = tableType === "coil" ? MAX_WRITE_COILS_QUANTITY : 0;
    this.readFunction = readFunctionFor(tableType);
  }

  validateRead(address: number, quantity: number): Result<void> {
    return this.validateRange(address, quantity, this.maxRead);
  }

  /** Reject read-only tables and non-bit coil values without sending a request. */
  validateWrite(address: number, values: number[]): Result<void> {
    if (this.tableType !== "coil") {
      return fail(
        createMamepError({
          code: "BASIC_TABLES_READ_ONLY",
          category: "capability",
          userMessageKey: "errors.internal",
          technicalMessage: `table type is read-only: ${this.tableType}`,
        }),
      );
    }
    const range = this.validateRange(address, values.length, this.maxWrite);
    if (!range.ok) return range;
    if (values.some((value) => value !== 0 && value !== 1)) {
      return fail(
        createMamepError({
          code: "BASIC_TABLES_INVALID_COIL_VALUE",
          category: "validation",
          userMessageKey: "errors.internal",
          technicalMessage: "coil values must be 0 or 1",
        }),
      );
    }
    return ok(undefined);
  }

  private validateRange(
    address: number,
    quantity: number,
    maximum: number,
  ): Result<void> {
    if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > maximum ||
      !Number.isInteger(address) ||
      address < 0 ||
      address + quantity > 0x10000
    ) {
      return fail(
        createMamepError({
          code: "BASIC_TABLES_INVALID_RANGE",
          category: "validation",
          userMessageKey: "errors.internal",
          technicalMessage: `invalid basic table range: address=${address}, quantity=${quantity}, maximum=${maximum}`,
        }),
      );
    }
    return ok(undefined);
  }

  encodeRead(request: CodecReadRequest): Uint8Array {
    const start = request.addresses[0] ?? 0;
    const valid = this.validateRead(start, request.addresses.length);
    if (!valid.ok) throw valid.error;
    return encodeReadPdu(this.readFunction, start, request.addresses.length);
  }

  encodeWrite(request: CodecWriteRequest): Uint8Array {
    const start = request.entries[0]?.address ?? 0;
    const values = request.entries.map(entry => entry.value);
    const valid = this.validateWrite(start, values);
    if (!valid.ok) throw valid.error;
    return encodeWritePdu(this.writeFunction, start, values);
  }

  responseLength(expect: CodecExpect) {
    const size = expect.kind === "read"
      ? expectedResponseLength(readKindFor(this.tableType), expect.request.addresses.length).normal - 3
      : 5;
    return [{ size }];
  }

  decodeResponse(pdu: Uint8Array, expect: CodecExpect): Result<CodecDecodedResponse> {
    const result = decodeResponsePdu(pdu, expect.kind === "read"
      ? { kind: readKindFor(this.tableType), startAddress: expect.request.addresses[0] ?? 0, quantity: expect.request.addresses.length }
      : { kind: "write-multiple-coils", address: expect.request.entries[0]?.address ?? 0, quantity: expect.request.entries.length },
      "MODBUS");
    if (!result.ok) return result;
    if (result.value.kind === "exception") return ok(result.value);
    return "values" in result.value ? ok({ kind: "read", values: result.value.values }) : ok({ kind: "write" });
  }
}

const coreCodecs = new Map(
  BASIC_SHEET_TYPE_IDS.map((tableType) => {
    const codec = new BasicTablesCodec(tableType);
    return [codec.protocolId, codec] as const;
  }),
);

/** Resolve a core RTU table without allowing plugin protocols onto the connection. */
export function getBasicTablesCodec(
  protocol: string,
): BasicTablesCodec | undefined {
  return coreCodecs.get(protocol);
}

/** 向注册表注册全部基础表 codec（coil/discrete-input/input-register），三端装配共用。 */
export function registerBasicTablesCodecs(registry: CodecRegistry): void {
  for (const tableType of [
    "coil",
    "discrete-input",
    "input-register",
  ] as const) {
    registry.register(new BasicTablesCodec(tableType));
  }
}
