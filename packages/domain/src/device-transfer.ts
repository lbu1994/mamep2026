/** Offsets and lengths refer to the PDU, including its function byte. */
export interface PduLengthRule {
  match?: { offset: number; value: number } | undefined;
  size: number;
  lengthField?:
    { offset: number; bytes: 1 | 2; endian: "big" | "little" } | undefined;
}
export interface DevicePdu {
  pdu: number[];
  response: PduLengthRule[];
}
export type DeviceTransferRequest =
  | { version: 0; action: "open"; pluginId: string; unitAddress: number }
  | {
      version: 0;
      action: "exchange";
      pluginId: string;
      token: string;
      request: DevicePdu;
    }
  | { version: 0; action: "close"; pluginId: string; token: string };
export interface DeviceTransferReply {
  token?: string | undefined;
  pdu?: number[] | undefined;
}

/** Validate framing budgets even when called by a local host. */
export function validDevicePdu(request: DevicePdu): boolean {
  const integer = (value: number, min: number, max: number) =>
    Number.isInteger(value) && value >= min && value <= max;
  return (
    request.pdu.length > 0 &&
    request.pdu.length <= 253 &&
    request.pdu.every((value) => integer(value, 0, 255)) &&
    request.response.length > 0 &&
    request.response.length <= 8 &&
    request.response.every(
      (rule) =>
        integer(rule.size, 1, 253) &&
        (rule.match === undefined ||
          (integer(rule.match.offset, 0, 252) &&
            integer(rule.match.value, 0, 255))) &&
        (rule.lengthField === undefined ||
          (integer(rule.lengthField.offset, 0, 251) &&
            [1, 2].includes(rule.lengthField.bytes) &&
            ["big", "little"].includes(rule.lengthField.endian))),
    )
  );
}
