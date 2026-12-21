import { createServer, type Socket } from "node:net";
import { once } from "node:events";
import { test as winform } from "@mamep2026/e2e-fixtures/winform";

class Loopback {
  readonly registers = new Map<number, number>();
  readonly requests: Buffer[] = [];
  readonly sockets = new Set<Socket>();
  connections = 0;
  hold = false;
  private pendingReply?: () => void;

  release() {
    if (!this.pendingReply) throw new Error("Missing pending TCP reply");
    this.hold = false;
    this.pendingReply();
    delete this.pendingReply;
  }
  private readonly server = createServer((socket) => this.accept(socket));

  async start() {
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
  }

  get port() {
    const address = this.server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing TCP listener");
    return address.port;
  }

  drop() {
    for (const socket of this.sockets) socket.destroy();
  }

  async stop() {
    if (!this.server.listening) return;
    this.drop();
    await new Promise<void>((resolve, reject) =>
      this.server.close((error) => (error ? reject(error) : resolve())),
    );
  }

  private accept(socket: Socket) {
    this.connections++;
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 7) {
        const length = pending.readUInt16BE(4) + 6;
        if (length < 12 || length > 260) return socket.destroy();
        if (pending.length < length) return;
        const frame = pending.subarray(0, length);
        pending = pending.subarray(length);
        this.requests.push(frame);
        if (this.hold)
          this.pendingReply = () => socket.write(this.response(frame));
        else socket.write(this.response(frame));
      }
    });
  }

  // FC 65 and 66 belong to the same test codec used by Electron and VSCode.
  private response(frame: Buffer) {
    const fc = frame.readUInt8(7);
    const start = frame.readUInt16BE(8);
    const count = frame.readUInt16BE(10);
    const pdu = [fc];
    if ((fc === 3 || fc === 65) && count > 0 && count <= 125) {
      pdu.push(count * 2);
      for (let index = 0; index < count; index++) {
        const value = this.registers.get(start + index) ?? 0;
        pdu.push(value >> 8, value & 255);
      }
    } else if (
      (fc === 16 || fc === 66) &&
      frame.length === (fc === 16 ? 13 : 12) + count * 2
    ) {
      const offset = fc === 16 ? 13 : 12;
      for (let index = 0; index < count; index++)
        this.registers.set(
          start + index,
          frame.readUInt16BE(offset + index * 2),
        );
      if (fc === 16) pdu.push(...frame.subarray(8, 12));
    } else {
      pdu.splice(0, 1, fc | 128, 3);
    }
    const header = Buffer.from(frame.subarray(0, 7));
    header.writeUInt16BE(1 + pdu.length, 4);
    return Buffer.concat([header, Buffer.from(pdu)]);
  }
}

export const test = winform.extend<{ device: Loopback }>({
  // eslint-disable-next-line no-empty-pattern -- The loopback server needs no browser fixtures.
  device: async ({}, provide, info) => {
    const device = new Loopback();
    await device.start();
    try {
      await provide(device);
    } finally {
      await device.stop();
      await info.attach("tcp-requests.json", {
        contentType: "application/json",
        body: JSON.stringify(
          device.requests.map((frame) => frame.toString("hex")),
        ),
      });
    }
  },
});
