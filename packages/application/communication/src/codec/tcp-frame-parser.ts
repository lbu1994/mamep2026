import {
  decodeResponsePdu, expectedResponseLength, functionCodeForKind,
  type ExpectedResponse, type TcpExpectedResponse,
} from "@mamep2026/protocol-modbus";
import { devicePduParser } from "./device-pdu";

/** 内置功能码和插件共用串口及 MBAP 分帧、校验和事务关联。 */
export function builtinFrameParser(expect: ExpectedResponse | TcpExpectedResponse) {
  const tcp = "transactionId" in expect;
  const parser = devicePduParser({
    pdu: [functionCodeForKind(expect.kind)],
    response: [{ size: expectedResponseLength(expect.kind, expect.quantity).normal - 3 }],
  }, tcp ? expect.unitId : expect.slaveAddress, tcp, tcp ? expect.transactionId : 0, true);
  return {
    push(chunk: Uint8Array) {
      const result = parser.push(chunk);
      if (!result.done) return result;
      const pdu = tcp ? result.frame.subarray(7) : result.frame.subarray(1, -2);
      const outcome = result.outcome.ok
        ? decodeResponsePdu(pdu, expect, tcp ? "TCP" : "RTU")
        : result.outcome;
      return { done: true as const, frame: result.frame, outcome };
    },
  };
}
