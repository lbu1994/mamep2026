import { SerialPort } from "serialport";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./adb";

/** Read peer settings from the existing slave configuration; require a physical port override. */
export function usbReceiveSettings() {
  const peerPort = process.env.MAMEP_ANDROID_USB_PEER_PORT;
  if (!peerPort?.trim()) {
    throw new Error(
      "Set MAMEP_ANDROID_USB_PEER_PORT to the PC physical USB serial port. Stop other users of that port first.",
    );
  }
  const raw: unknown = JSON.parse(
    readFileSync(
      path.join(REPO_ROOT, "scripts/modbus-slave/modbus-slave.config.json"),
      "utf8",
    ),
  );
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("baudRate" in raw) ||
    typeof raw.baudRate !== "number" ||
    !("dataBits" in raw) ||
    raw.dataBits !== 8 ||
    !("stopBits" in raw) ||
    raw.stopBits !== 1 ||
    !("parity" in raw) ||
    raw.parity !== "none" ||
    !("slaveAddress" in raw) ||
    raw.slaveAddress !== 1
  ) {
    throw new Error(
      "The USB receive suite requires the existing slave configuration to use 8N1 and unit 1.",
    );
  }
  const baudRate = raw.baudRate;
  if (![9600, 19200, 38400, 57600, 115200].includes(baudRate)) {
    throw new Error("The USB receive suite supports 9600 through 115200 baud.");
  }
  const durationSeconds = Number(
    process.env.MAMEP_ANDROID_USB_DURATION_SECONDS ?? 15,
  );
  if (
    !Number.isInteger(durationSeconds) ||
    durationSeconds < 5 ||
    durationSeconds > 120
  ) {
    throw new Error(
      "MAMEP_ANDROID_USB_DURATION_SECONDS must be an integer from 5 to 120.",
    );
  }
  const memoryBudget = process.env.MAMEP_ANDROID_USB_MAX_PSS_GROWTH_KIB;
  const maxPssGrowthKiB =
    memoryBudget === undefined ? null : Number(memoryBudget);
  if (
    maxPssGrowthKiB !== null &&
    (!Number.isFinite(maxPssGrowthKiB) || maxPssGrowthKiB <= 0)
  ) {
    throw new Error(
      "MAMEP_ANDROID_USB_MAX_PSS_GROWTH_KIB must be a positive number.",
    );
  }
  return {
    peerPort,
    baudRate,
    durationSeconds,
    maxPssGrowthKiB,
    deviceName: process.env.MAMEP_ANDROID_USB_DEVICE_NAME,
    // 8N1 uses ten line bits per byte. One write avoids JS timer gaps.
    streamBytes: Math.ceil((baudRate / 10) * durationSeconds),
  };
}

/** Generate a reproducible byte sequence with different seeds for separate connections. */
export function receivePattern(length: number, seed: number): Buffer {
  const output = Buffer.alloc(length);
  let value = seed >>> 0;
  for (let index = 0; index < length; index++) {
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    output[index] = value & 0xff;
  }
  return output;
}

/** Own only the selected PC port. No external process is stopped or killed. */
export class UsbSerialPeer {
  private readonly port: SerialPort;
  private opening = false;
  private closeRequested = false;
  private slaveEnabled = false;
  private requestBuffer = Buffer.alloc(0);
  readonly errors: string[] = [];
  readonly requests: string[] = [];
  readonly responses: string[] = [];

  constructor(port: string, baudRate: number) {
    this.port = new SerialPort({
      path: port,
      baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: "none",
      rtscts: false,
      xon: false,
      xoff: false,
      autoOpen: false,
    });
    this.port.on("error", (error: Error) => {
      if (this.errors.length < 20) this.errors.push(error.message);
    });
    this.port.on("data", (data: Buffer) => this.receiveRequest(data));
  }

  async open(): Promise<void> {
    this.opening = true;
    this.closeRequested = false;
    await new Promise<void>((resolve, reject) => {
      let expired = false;
      const timeout = setTimeout(() => {
        expired = true;
        reject(new Error("PC serial open timed out."));
      }, 10_000);
      this.port.open((error) => {
        clearTimeout(timeout);
        this.opening = false;
        if (expired || this.closeRequested) {
          // A late OS completion must not leave a port open after the test failed.
          if (!error)
            void this.close().catch((cause: unknown) => {
              if (this.errors.length < 20) this.errors.push(String(cause));
            });
          if (!expired)
            reject(new Error("PC serial open was cancelled during cleanup."));
          return;
        }
        if (error) reject(error);
        else resolve();
      });
    });
  }

  /** Resolve only after the OS reports transmission drained; always bound the wait. */
  async send(data: Buffer, timeoutMs: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("PC serial transmit/drain timed out.")),
        timeoutMs,
      );
      const finish = (error?: Error | null) => {
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve();
      };
      this.port.write(data, (error) => {
        if (error) finish(error);
        else this.port.drain(finish);
      });
    });
  }

  enableReadResponder(): void {
    this.requestBuffer = Buffer.alloc(0);
    this.slaveEnabled = true;
  }

  private receiveRequest(data: Buffer): void {
    if (!this.slaveEnabled) {
      if (this.errors.length < 20)
        this.errors.push(
          "Unexpected phone transmission during the receive-only phase.",
        );
      return;
    }
    if (
      this.requestBuffer.length + data.length > 256 ||
      this.requests.length >= 20
    ) {
      if (this.errors.length < 20)
        this.errors.push("Unexpected or excessive RTU request data.");
      this.slaveEnabled = false;
      return;
    }
    this.requestBuffer = Buffer.concat([this.requestBuffer, data]);
    // Fixed independent wire vectors: unit 1, FC03, register 0, one word = 0x1234.
    const request = Buffer.from("010300000001840a", "hex");
    const response = Buffer.from("0103021234b533", "hex");
    while (this.requestBuffer.length >= request.length) {
      const frame = this.requestBuffer.subarray(0, request.length);
      this.requestBuffer = this.requestBuffer.subarray(request.length);
      this.requests.push(frame.toString("hex"));
      if (!frame.equals(request)) {
        if (this.errors.length < 20)
          this.errors.push(`Unexpected RTU request: ${frame.toString("hex")}`);
        continue;
      }
      this.responses.push(response.toString("hex"));
      void this.send(response, 2000).catch((error: unknown) => {
        if (this.errors.length < 20) this.errors.push(String(error));
      });
    }
  }

  async close(): Promise<{ portClosed: boolean }> {
    this.closeRequested = true;
    this.slaveEnabled = false;
    if (this.opening) {
      throw new Error(
        "PC serial open is still pending; a late completion will be closed. Cleanup is not yet confirmed.",
      );
    }
    if (this.port.isOpen) {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("PC serial close timed out.")),
          5000,
        );
        this.port.close((error) => {
          clearTimeout(timeout);
          if (error) reject(error);
          else resolve();
        });
      });
    }
    return { portClosed: !this.port.isOpen };
  }
}
