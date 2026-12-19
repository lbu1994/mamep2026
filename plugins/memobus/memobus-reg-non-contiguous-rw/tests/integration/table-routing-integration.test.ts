/**
 * 已安装插件表的表服务路由：本插件原本位于 memobus-memory-byte-rw 的跨插件路由矩阵中，
 * 迁移到插件目录后继续用真实 MemobusCodec 覆盖 RTU/TCP 的读/写帧。
 */
import { describe, expect, it } from "vitest";
import { CommunicationSession } from "@mamep2026/communication";
import {
  createDefaultRtuProfile,
  createDefaultTcpProfile,
  createEmptyRow,
} from "@mamep2026/domain";
import { runtimeFromLocalEntry } from "@mamep2026/plugin-api/host";
import { buildRtuFrame, buildTcpFrame } from "@mamep2026/protocol-modbus";
import { commitAddress, RegisterTableService } from "@mamep2026/register-table";
import { FakeTransport, VirtualClock } from "@mamep2026/test-kit";
import { createPluginTestHarness } from "@mamep2026/test-kit/plugin";
import * as entry from "../../src/plugin";

const cases = [
  "67 01 0D 00 01 10 00",
  "67 01 0D 00 02 00 12",
  "67 01 0E 00 01 00 02 10 00 00 12",
  "67 01 0E 00 01",
] as const;
const [readRequest, readReply, writeRequest, writeReply] = cases;

describe.each(["rtu", "tcp"] as const)(
  "installed table over %s",
  (protocol) => {
    it("reads and writes through the table service", async () => {
      const fixture = createPluginTestHarness();
      const clock = new VirtualClock();
      const transport = new FakeTransport();
      const session = new CommunicationSession({
        clock,
        transport,
        codecRegistry: fixture.codecs,
        config:
          protocol === "tcp"
            ? createDefaultTcpProfile()
            : createDefaultRtuProfile(),
      });
      try {
        expect(
          fixture.registry.register(entry.manifest, {
            source: "installed",
            runtime: runtimeFromLocalEntry(entry),
            executionMode: "same-process",
          }).ok,
        ).toBe(true);
        const table = fixture.registry
          .getContributions<{ protocolId: string }>("tableTypes")
          .find((item) => item.payload.protocolId === `${entry.manifest.id}:standard`);
        if (!table) throw new Error("Table missing");
        const route = {
          protocol: table.payload.protocolId,
          unitAddress: 1,
        };
        const parsed = commitAddress(
          { ...createEmptyRow(), dataType: "hex" },
          "1000",
          "hex",
          undefined,
          fixture.dataTypes,
        );
        if (!parsed.ok) throw new Error(parsed.error.code);
        const row = { ...parsed.value, cellText: "12" };
        const service = new RegisterTableService({
          clock,
          getSession: () => session,
          getAddressTransform: () => null,
          dataTypeResolver: fixture.dataTypes,
        });
        expect((await session.connect()).ok).toBe(true);
        const frame = (hex: string, tx: number) => {
          const pdu = Uint8Array.from(
            Buffer.from(hex.replaceAll(" ", ""), "hex"),
          );
          return protocol === "tcp"
            ? buildTcpFrame(tx, 1, pdu)
            : buildRtuFrame(1, pdu);
        };
        for (const [tx, request, reply] of [
          [0, readRequest, readReply],
          [1, writeRequest, writeReply],
        ] as const) {
          const pending =
            tx === 0
              ? service.readRow(row, route)
              : service.writeRow(row, {}, route);
          for (
            let n = 0;
            n < 100 && transport.sentFrames.length <= tx;
            n++
          )
            await Promise.resolve();
          expect(transport.sentFrames[tx]).toEqual(frame(request, tx));
          transport.simulateData(frame(reply, tx));
          expect((await pending).ok).toBe(true);
        }
      } finally {
        await session.disconnect();
        await fixture.dispose();
      }
    });
  },
);
