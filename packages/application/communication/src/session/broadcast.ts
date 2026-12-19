/**
 * RTU 广播（从站地址 0）规则。
 * - 仅串口（RTU）传输生效；TCP Unit ID 0 是普通单元标识，不适用本规则；
 * - 读取：禁止，会话层直接拒绝、不发送任何帧；
 * - 写入（FC10 / FC0F）：发送后不等待应答，静默等待后视为写入成功；
 *   不回读、不自动重试（无法判断设备是否已执行，重试可能重复写入）；
 * - 轮询：不纳入，不产生请求。
 */
import { createMamepError, type MamepError } from "@mamep2026/domain";

export const RTU_BROADCAST_UNIT_ADDRESS = 0;

/**
 * 广播写入发送后的静默等待（ms）。
 * 临时默认值：具体取值待用户确认，可经 SessionOptions.broadcastSettleMs 覆盖。
 */
export const DEFAULT_BROADCAST_SETTLE_MS = 50;

/** 当前传输为串口且地址为 0 时为广播。 */
export function isRtuBroadcast(
  transportProtocol: string,
  unitAddress: number,
): boolean {
  return (
    transportProtocol === "rtu" && unitAddress === RTU_BROADCAST_UNIT_ADDRESS
  );
}

export function broadcastReadNotAllowedError(): MamepError {
  return createMamepError({
    code: "BROADCAST_READ_NOT_ALLOWED",
    category: "validation",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.broadcastReadNotAllowed",
    technicalMessage:
      "RTU slave address 0 is broadcast; read requests are not allowed",
  });
}
