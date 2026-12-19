import { createMamepError, type MamepError } from "@mamep2026/domain";

export function cancelledError(reason: string): MamepError {
  return createMamepError({
    code: "CANCELLED",
    category: "cancellation",
    severity: "info",
    retryable: false,
    userMessageKey: "errors.cancelled",
    technicalMessage: reason,
  });
}

export function notConnectedError(): MamepError {
  return createMamepError({
    code: "CONNECTION_NOT_CONNECTED",
    category: "connection",
    severity: "warning",
    retryable: false,
    userMessageKey: "errors.notConnected",
    technicalMessage: "session is not connected",
  });
}

/** 未知 codecId：构造期报错，不静默回退。 */
export function codecNotFoundError(codecId: string): MamepError {
  return createMamepError({
    code: "CODEC_NOT_FOUND",
    category: "capability",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.internal",
    technicalMessage: `codec not found for protocol: ${codecId}`,
  });
}

/** 非连续读写需要 codec 协议（内置 rtu/tcp 不支持）。 */
export function codecRequiredError(): MamepError {
  return createMamepError({
    code: "CODEC_REQUIRED",
    category: "capability",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.internal",
    technicalMessage: "codec protocol required for this operation",
  });
}

export function timeoutError(timeoutMs: number): MamepError {
  return createMamepError({
    code: "REQUEST_TIMEOUT",
    category: "timeout",
    severity: "error",
    retryable: true,
    userMessageKey: "errors.requestTimeout",
    technicalMessage: `no response within ${timeoutMs}ms`,
  });
}

/** quantity 越界守卫：读 ≤125、写 ≤123，由会话层统一校验。 */
export function quantityOutOfRangeError(operation: "read" | "write", quantity: number): MamepError {
  return createMamepError({
    code: "QUANTITY_OUT_OF_RANGE",
    category: "validation",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.internal",
    technicalMessage: `invalid ${operation} quantity: ${quantity}`,
  });
}

export function requestRouteInvalidError(unitAddress: number): MamepError {
  return createMamepError({
    code: "REQUEST_ROUTE_INVALID",
    category: "validation",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.requestRouteInvalid",
    technicalMessage: `invalid unit address in request route: ${unitAddress}`,
  });
}

export function requestRouteProtocolMismatchError(
  requestProtocol: string,
  sessionProtocol: string,
): MamepError {
  return createMamepError({
    code: "REQUEST_ROUTE_PROTOCOL_MISMATCH",
    category: "capability",
    severity: "warning",
    retryable: false,
    userMessageKey: "errors.requestRouteProtocolMismatch",
    technicalMessage: `request protocol ${requestProtocol} does not match session protocol ${sessionProtocol}`,
  });
}

export function modbusExceptionError(exceptionCode: number): MamepError {
  return createMamepError({
    code: `MODBUS_EXCEPTION_${exceptionCode.toString(16).toUpperCase().padStart(2, "0")}`,
    category: "modbus-exception",
    severity: "warning",
    retryable: false,
    userMessageKey: "errors.modbusException",
    technicalMessage: `modbus exception code ${exceptionCode}`,
  });
}

export function unexpectedResponseKindError(operation: string, decoded: unknown): MamepError {
  return createMamepError({
    code: "UNEXPECTED_RESPONSE_KIND",
    category: "protocol",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.unexpectedResponse",
    technicalMessage: `unexpected response kind for ${operation}: ${String(decoded)}`,
  });
}
