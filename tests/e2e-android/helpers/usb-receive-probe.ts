import type { Page } from "@playwright/test";

interface NativeUsbPlugin {
  listSerialPorts(): Promise<unknown>;
  openSerial(params: {
    deviceName: string;
    baudRate: number;
    dataBits: number;
    stopBits: number;
    parity: string;
    flowControl: string;
  }): Promise<void>;
  close(): Promise<void>;
  addListener(
    event: "data" | "error" | "closed",
    callback: (payload: unknown) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

/** Install a bounded observer in the real WebView, without changing app code. */
export async function installUsbReceiveProbe(page: Page, capacity: number) {
  return page.evaluateHandle(async (maxBytes) => {
    const runtime = window.Capacitor;
    if (runtime?.getPlatform?.() !== "android" || !runtime.registerPlugin) {
      throw new Error(
        "The USB receive test requires a native Android WebView.",
      );
    }
    const plugin = runtime.registerPlugin<NativeUsbPlugin>("MamepTransport");
    // Allocate before memory sampling. Reuse storage across all capture phases.
    const bytes = new Uint8Array(maxBytes);
    const maxEvents = 50_000;
    const eventTimes = new Float64Array(maxEvents);
    const eventSizes = new Uint32Array(maxEvents);
    let byteCount = 0;
    let eventCount = 0;
    let largestChunk = 0;
    let closedCount = 0;
    let invalidPayloads = 0;
    let startedAt = performance.now();
    const errors: string[] = [];
    const handles: { remove(): Promise<void> }[] = [];
    const recordError = (message: string) => {
      if (errors.length < 20) errors.push(message);
    };
    try {
      handles.push(
        await plugin.addListener("data", (payload) => {
          if (
            typeof payload !== "object" ||
            payload === null ||
            !("data" in payload) ||
            typeof payload.data !== "string"
          ) {
            invalidPayloads++;
            return;
          }
          try {
            const decoded = atob(payload.data);
            if ("bytes" in payload && payload.bytes !== decoded.length) {
              invalidPayloads++;
            }
            if (byteCount + decoded.length <= bytes.length) {
              for (let index = 0; index < decoded.length; index++) {
                bytes[byteCount + index] = decoded.charCodeAt(index);
              }
            }
            if (eventCount < maxEvents) {
              eventTimes[eventCount] = performance.now() - startedAt;
              eventSizes[eventCount] = decoded.length;
            }
            byteCount += decoded.length;
            eventCount++;
            largestChunk = Math.max(largestChunk, decoded.length);
          } catch (error) {
            recordError(String(error));
          }
        }),
      );
      handles.push(
        await plugin.addListener("error", (payload) => {
          recordError(JSON.stringify(payload));
        }),
      );
      handles.push(
        await plugin.addListener("closed", () => {
          closedCount++;
        }),
      );
    } catch (error) {
      await Promise.all(handles.map((handle) => handle.remove()));
      throw error;
    }
    const stats = () => ({
      byteCount,
      eventCount,
      largestChunk,
      closedCount,
      invalidPayloads,
      errors: [...errors],
      overflow: byteCount > maxBytes || eventCount > maxEvents,
      elapsedMs: performance.now() - startedAt,
    });
    return {
      async ports() {
        const payload = await plugin.listSerialPorts();
        if (
          typeof payload !== "object" ||
          payload === null ||
          !("ports" in payload) ||
          !Array.isArray(payload.ports)
        ) {
          throw new Error("Invalid USB enumeration response.");
        }
        return payload.ports.map((entry: unknown) => {
          if (
            typeof entry !== "object" ||
            entry === null ||
            !("deviceName" in entry) ||
            typeof entry.deviceName !== "string" ||
            !("label" in entry) ||
            typeof entry.label !== "string"
          ) {
            throw new Error("Invalid USB port entry.");
          }
          return { deviceName: entry.deviceName, label: entry.label };
        });
      },
      open(deviceName: string, baudRate: number) {
        return plugin.openSerial({
          deviceName,
          baudRate,
          dataBits: 8,
          stopBits: 1,
          parity: "none",
          flowControl: "off",
        });
      },
      close() {
        return plugin.close();
      },
      reset() {
        byteCount = 0;
        eventCount = 0;
        largestChunk = 0;
        closedCount = 0;
        invalidPayloads = 0;
        errors.length = 0;
        startedAt = performance.now();
      },
      stats,
      snapshot() {
        // Transfer captures only after sampling; avoid per-byte CDP traffic.
        let binary = "";
        const size = Math.min(byteCount, maxBytes);
        for (let offset = 0; offset < size; offset += 4096) {
          binary += String.fromCharCode(
            ...bytes.subarray(offset, Math.min(offset + 4096, size)),
          );
        }
        const sizeOfEvents = Math.min(eventCount, maxEvents);
        return {
          ...stats(),
          data: btoa(binary),
          eventTimesMs: Array.from(eventTimes.subarray(0, sizeOfEvents)),
          eventSizes: Array.from(eventSizes.subarray(0, sizeOfEvents)),
        };
      },
      async dispose() {
        // Try every removal even if closing or one removal fails.
        const results = await Promise.allSettled([
          plugin.close(),
          ...handles.map((handle) => handle.remove()),
        ]);
        const failures = results.filter(
          (result) => result.status === "rejected",
        );
        if (failures.length > 0)
          throw new Error(
            `USB probe cleanup failed: ${JSON.stringify(failures)}`,
          );
        return { nativeCloseResolved: true, removedListeners: handles.length };
      },
    };
  }, capacity);
}

export type UsbReceiveProbe = Awaited<
  ReturnType<typeof installUsbReceiveProbe>
>;

export function captureUsb(probe: UsbReceiveProbe) {
  return probe.evaluate((receiver) => receiver.snapshot());
}

export type UsbCapture = Awaited<ReturnType<typeof captureUsb>>;
