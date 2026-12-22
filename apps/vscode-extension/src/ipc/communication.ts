import { revokeRows } from "@mamep2026/application";
import { fail } from "@mamep2026/domain";
import { captureStoredDeviceToolAccess } from "@mamep2026/platform-node/device-tool-access";
import { createMamepError, ok } from "@mamep2026/domain";
import {
  readVerifySettingsFromPayload,
  registerRowFromPayload,
  rtuConnectionProfileFromPayload,
  tcpConnectionProfileFromPayload,
  toBatchReadSummaryPayload,
  toWriteOutcomePayload,
  type HostErrorMessage,
  type HostRequestMessage,
  type HostResponseMessage,
} from "@mamep2026/platform-api";
import { type IpcDeps, sessionResult, sessionVoid } from "./responses";

export async function handleConnection(
  message: Extract<
    HostRequestMessage,
    {
      kind:
        | "serial-enumerate"
        | "session-connect"
        | "session-disconnect"
        | "session-get-state"
        | "session-set-slave-address"
        | "session-set-unit-id"
        | "session-set-address-transform"
        | "device-transfer";
    }
  >,
  deps: IpcDeps,
): Promise<HostResponseMessage | HostErrorMessage> {
  switch (message.kind) {
    case "serial-enumerate":
      return sessionResult(message, () => deps.session.enumerateSerialPorts());
    case "session-connect": {
      const { portId, profile, slaveAddress, protocol } = message.payload;
      return sessionResult(message, () =>
        deps.session.connect(
          portId,
          rtuConnectionProfileFromPayload(profile),
          slaveAddress,
          protocol !== undefined && protocol !== "rtu" ? { protocol } : undefined,
        ),
      );
    }
    case "session-disconnect":
      return sessionResult(message, () => deps.session.disconnect());
    case "session-get-state":
      return sessionResult(message, () =>
        Promise.resolve({
          ok: true,
          value: { connectionState: deps.session.getConnectionState() },
        }),
      );
    case "session-set-slave-address":
      return sessionVoid(message, () => deps.session.setSlaveAddress(message.payload.slave));
    case "session-set-unit-id":
      // TCP Unit ID 会话内动态修改：渲染端按活动协议路由到本 kind。
      return sessionVoid(message, () => deps.session.setUnitId(message.payload.unitId));
    case "session-set-address-transform":
      // 表级 Address Adjust：host 端会话同步活动表地址变换配置。
      return sessionVoid(message, () => deps.session.setAddressTransform(message.payload));
    case "device-transfer":
      return sessionResult(message, async () => {
        const allowed = await captureStoredDeviceToolAccess(
          deps.pluginStore,
          message.payload.pluginId,
        );
        const session = deps.session.getSession?.();
        if (!allowed.ok) {
          session?.releaseDeviceTransfer(message.payload.pluginId);
          return allowed;
        }
        if (session == null)
          return fail(
            createMamepError({
              code: "CONNECTION_NOT_CONNECTED",
              category: "connection",
              userMessageKey: "errors.notConnected",
              technicalMessage: "Connect a device before reading.",
            }),
          );
        return session.deviceRequest(message.payload, allowed.value);
      });
  }
}

export async function handleRegisters(
  message: Extract<
    HostRequestMessage,
    {
      kind:
        | "session-read-row"
        | "session-write-row"
        | "session-batch-read"
        | "session-revoke-rows"
        | "session-batch-cancel"
        | "session-update-polling-targets"
        | "session-polling-start"
        | "session-polling-stop"
        | "session-trace-start"
        | "session-trace-stop"
        | "session-tcp-connect";
    }
  >,
  deps: IpcDeps,
): Promise<HostResponseMessage | HostErrorMessage> {
  switch (message.kind) {
    case "session-read-row": {
      const { row, route } = message.payload;
      return sessionResult(message, () => deps.session.readRow(registerRowFromPayload(row), route));
    }
    case "session-write-row": {
      const { row, writeVerify, route } = message.payload;
      return sessionResult(message, async () => {
        const result = await deps.session.writeRow(
          registerRowFromPayload(row),
          writeVerify !== undefined
            ? { writeVerify: readVerifySettingsFromPayload(writeVerify) }
            : undefined,
          route,
        );
        return result.ok ? ok(toWriteOutcomePayload(result.value)) : result;
      });
    }
    case "session-batch-read": {
      const { batchId, rows, route } = message.payload;
      return sessionResult(message, async () => {
        const handle = deps.session.readAllRows(
          rows.map((r) => ({
            key: r.key,
            sheetId: r.sheetId,
            address: r.address,
            ...(r.rowFormat !== undefined && { rowFormat: r.rowFormat }),
            ...(r.quantity !== undefined ? { quantity: r.quantity } : {}),
          })),
          batchId,
          route,
        );
        const result = await handle.promise;
        return result.ok ? ok({ summary: toBatchReadSummaryPayload(result.value) }) : result;
      });
    }
    case "session-revoke-rows":
      return sessionVoid(message, () => {
        revokeRows(new Set(message.payload.rowIds));
      });
    case "session-batch-cancel":
      // 远程批任务取消：按 batchId 取消活动批任务（未知 id 安全 no-op）。
      return sessionVoid(message, () => deps.session.cancelBatch(message.payload.batchId));
    case "session-update-polling-targets":
      return sessionVoid(message, () =>
        deps.session.updatePollingTargets(
          message.payload.rows.map((row) => ({
            key: row.key,
            sheetId: row.sheetId,
            address: row.address,
            route: row.route,
            ...(row.rowFormat !== undefined && { rowFormat: row.rowFormat }),
            ...(row.quantity !== undefined ? { quantity: row.quantity } : {}),
          })),
        ),
      );
    case "session-polling-start":
      return sessionVoid(message, () => deps.session.startPolling());
    case "session-polling-stop":
      return sessionVoid(message, () => deps.session.stopPolling());
    case "session-trace-start":
      return sessionVoid(message, () =>
        deps.session.traceStart(
          message.payload.key,
          message.payload.address,
          message.payload.speedMs,
          message.payload.quantity,
          message.payload.route,
          message.payload.identity,
        ),
      );
    case "session-trace-stop":
      return sessionVoid(message, () => deps.session.traceStop(message.payload.key));
    case "session-tcp-connect": {
      // 两端 TCP 接线：profile 即连接参数，无串口句柄。
      const { profile } = message.payload;
      return sessionResult(message, () =>
        deps.session.connectTcp(tcpConnectionProfileFromPayload(profile)),
      );
    }
  }
}
