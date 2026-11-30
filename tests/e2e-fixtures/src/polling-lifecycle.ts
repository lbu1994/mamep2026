import { expect, type Frame, type Page, type TestInfo } from "@playwright/test";
import { createServer, type Socket } from "node:net";
import { performance } from "node:perf_hooks";
import { setTimeout as observe } from "node:timers/promises";

const MAX_EVENTS = 4096;
const OBSERVATION_MS = 1200;

interface TrafficEvent {
  direction: "request" | "response";
  timestampMs: number;
  transactionId: number;
  hex: string;
  delayMs: number;
}

/** A bounded FC03 peer. Times describe the peer socket, not UI dispatch or device sampling. */
export async function createPollingPeer(maxEvents = MAX_EVENTS) {
  if (!Number.isInteger(maxEvents) || maxEvents < 2 || maxEvents > 100_000)
    throw new Error("Invalid traffic evidence limit");
  const events: TrafficEvent[] = [];
  const errors: string[] = [];
  const expectedDisconnectErrors: string[] = [];
  let clientDisconnectRequested = false;
  const sockets = new Set<Socket>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let delayMs = 20;
  let incrementingValue: number | undefined;
  let pending = 0;
  let maxPending = 0;
  const server = createServer((socket) => {
    sockets.add(socket);
    let buffer = Buffer.alloc(0);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", (error: NodeJS.ErrnoException) => {
      // A client may reset an in-flight TCP read when the user disconnects.
      if (clientDisconnectRequested && error.code === "ECONNRESET") {
        expectedDisconnectErrors.push(error.message);
      } else {
        errors.push(error.message);
      }
    });
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 7) {
        const length = buffer.readUInt16BE(4);
        if (length < 2 || length > 254 || buffer.length > 4096) {
          errors.push("Invalid or oversized MBAP input");
          socket.destroy();
          return;
        }
        if (buffer.length < length + 6) return;
        const request = buffer.subarray(0, length + 6);
        buffer = buffer.subarray(length + 6);
        if (
          request.length !== 12 ||
          request.readUInt16BE(2) !== 0 ||
          request[6] !== 1 ||
          request[7] !== 3 ||
          request.readUInt16BE(8) !== 0 ||
          request.readUInt16BE(10) !== 1 ||
          events.length + pending + 2 > maxEvents
        ) {
          errors.push(
            `Unexpected request or evidence limit: ${request.toString("hex")}`,
          );
          socket.destroy();
          return;
        }
        const transactionId = request.readUInt16BE(0);
        const responseDelay = delayMs;
        events.push({
          direction: "request",
          timestampMs: performance.now(),
          transactionId,
          hex: request.toString("hex"),
          delayMs: responseDelay,
        });
        pending += 1;
        maxPending = Math.max(maxPending, pending);
        // Independent FC03 vector; default remains 0x1234 for lifecycle tests.
        const response = Buffer.from([0, 0, 0, 0, 0, 5, 1, 3, 2, 0x12, 0x34]);
        if (incrementingValue !== undefined) {
          response.writeUInt16BE(incrementingValue, 9);
          incrementingValue = (incrementingValue + 1) & 0xffff;
        }
        response.writeUInt16BE(transactionId, 0);
        const timer = setTimeout(() => {
          timers.delete(timer);
          pending -= 1;
          if (socket.destroyed) return;
          events.push({
            direction: "response",
            timestampMs: performance.now(),
            transactionId,
            hex: response.toString("hex"),
            delayMs: responseDelay,
          });
          socket.write(response);
        }, responseDelay);
        timers.add(timer);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("Missing TCP port");
  return {
    port: address.port,
    events,
    errors,
    expectClientDisconnect() {
      clientDisconnectRequested = true;
    },
    setIncrementingValues(start: number) {
      if (!Number.isInteger(start) || start < 0 || start > 0xffff)
        throw new Error("Invalid start word");
      incrementingValue = start;
    },
    get connections() {
      return sockets.size;
    },
    get completed() {
      return events.filter((event) => event.direction === "response").length;
    },
    setDelay(ms: number) {
      if (!Number.isInteger(ms) || ms < 0 || ms > 500)
        throw new Error("Invalid peer delay");
      delayMs = ms;
    },
    async expectCycles(count = 3) {
      const initial = events.filter(
        (event) => event.direction === "response",
      ).length;
      await expect
        .poll(
          () => events.filter((event) => event.direction === "response").length,
          { timeout: 15_000 },
        )
        .toBeGreaterThanOrEqual(initial + count);
    },
    async expectQuiet() {
      // Let an already sent request settle, then observe two full silence windows.
      await expect.poll(() => pending).toBe(0);
      for (let windowIndex = 0; windowIndex < 2; windowIndex += 1) {
        const before = events.length;
        await observe(OBSERVATION_MS);
        expect(events).toHaveLength(before);
      }
    },
    assertSerial() {
      expect(errors).toEqual([]);
      expect(maxPending).toBe(1);
      for (let index = 0; index < events.length; index += 1) {
        const event = events[index];
        expect(event?.direction).toBe(index % 2 === 0 ? "request" : "response");
        if (index % 2 === 1) {
          expect(event?.transactionId).toBe(events[index - 1]?.transactionId);
          expect(
            (event?.timestampMs ?? 0) - (events[index - 1]?.timestampMs ?? 0),
          ).toBeGreaterThanOrEqual((event?.delayMs ?? 0) - 2);
        }
      }
    },
    async attach(info: TestInfo, phases: unknown) {
      await info.attach("polling-peer-evidence", {
        body: Buffer.from(
          JSON.stringify(
            {
              source: "loopback TCP peer",
              events,
              errors,
              expectedDisconnectErrors,
              maxPending,
              connections: sockets.size,
              phases,
            },
            null,
            2,
          ),
        ),
        contentType: "application/json",
      });
    },
    async close() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

/** Connect through the production form and poll only one read-only register. */
export async function startTcpPolling(page: Page | Frame, port: number) {
  const modal = page.locator(".ant-modal-container:visible");
  await expect(modal).toBeVisible({ timeout: 30_000 });
  // afterOpenChange restores persisted fields when the opening animation ends.
  await expect
    .poll(() =>
      modal.evaluate((element) =>
        (element.closest(".ant-modal") ?? element)
          .getAnimations({ subtree: true })
          .some((animation) => animation.playState === "running"),
      ),
    )
    .toBe(false);
  await modal.getByText("Modbus TCP", { exact: true }).first().click();
  await modal.getByPlaceholder("192.168.1.10").fill("127.0.0.1");
  await modal.getByRole("spinbutton").nth(0).fill(String(port));
  await modal.getByRole("spinbutton").nth(2).fill("2000");
  await modal.getByRole("spinbutton").nth(3).fill("0");
  await modal
    .locator(".ant-modal-footer button")
    .filter({ hasText: /^Connect$/i })
    .click();
  await expect(
    page.getByRole("button", { name: "Online · Disconnect" }),
  ).toBeVisible();
  const address = page.locator('[data-register-cell="address"]').first();
  await address.click();
  await expect(address).toBeEditable();
  await address.fill("");
  await address.pressSequentially("0");
  await address.press("Enter");
  const poll = page.getByRole("switch", { name: /^Poll row/ }).first();
  await poll.click();
  await expect(poll).toBeChecked();
  await expect(
    page.locator('[data-register-cell="data"]').first(),
  ).toHaveAttribute("data-committed-value", "1234");
}
