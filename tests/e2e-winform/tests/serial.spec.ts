import { expect } from "@playwright/test";
import { test } from "@mamep2026/e2e-fixtures/winform";
import { edit, readFirst, writeFirst } from "../ui";

// Fixed RTU vectors include the CRC. Only the exact request receives a response.
const cases = [
  {
    address: "1",
    initial: "ABCD",
    value: "12AB",
    read: "010300010001d5ca",
    before: "010302abcd06e1",
    after: "01030212abf55b",
    write: "0110000100010212abea9e",
    ack: "0110000100015009",
  },
  {
    address: "1-2",
    initial: "1111 2222",
    value: "AAAA BBBB",
    read: "01030001000295cb",
    before: "0103041111222237b3",
    after: "010304aaaabbbbc948",
    write: "01100001000204aaaabbbb0118",
    ack: "0110000100021008",
  },
];

for (const vector of cases) {
  test(`Web Serial picker cancellation, FC03 and FC10 for ${vector.address}`, async ({
    app,
  }) => {
    const frames: string[] = [];
    let requests = 0;
    await app.exposeFunction("recordFrame", (frame: string) =>
      frames.push(frame),
    );
    await app.exposeFunction("requestCount", () => ++requests);
    await app.addInitScript((input) => {
      let written = false;
      const stream = new TransformStream<Uint8Array, Uint8Array>({
        async transform(bytes, controller) {
          const hex = Array.from(bytes, (byte) =>
            byte.toString(16).padStart(2, "0"),
          ).join("");
          await Reflect.get(window, "recordFrame")(hex);
          let response: string;
          if (hex === input.read)
            response = written ? input.after : input.before;
          else if (hex === input.write) {
            written = true;
            response = input.ack;
          } else throw new Error(`Unexpected RTU frame: ${hex}`);
          controller.enqueue(
            Uint8Array.from(response.match(/../g) ?? [], (pair) =>
              parseInt(pair, 16),
            ),
          );
        },
      });
      const port = {
        getInfo: () => ({ usbVendorId: 0x1234, usbProductId: 0x5678 }),
        readable: stream.readable,
        writable: stream.writable,
        open: async () => undefined,
        close: async () => undefined,
      };
      Object.defineProperty(navigator, "serial", {
        configurable: true,
        value: {
          getPorts: async () => [],
          async requestPort() {
            if ((await Reflect.get(window, "requestCount")()) === 1)
              throw new DOMException("Cancelled", "NotFoundError");
            return port;
          },
        },
      });
    }, vector);
    await app.reload();
    const dialog = app.getByRole("dialog", { name: /^(Connection Settings|连接设置)$/ });
    const picker = dialog.getByText(/^(Click to select serial port|点击选择串口)$/);
    await picker.click();
    await expect.poll(() => requests).toBe(1);
    await expect(dialog.locator(".connection-settings__port-name")).toHaveCount(
      0,
    );
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await picker.click();
    await expect(
      dialog.locator(".connection-settings__port-name"),
    ).toContainText("1234:5678");
    await dialog.getByRole("button", { name: /^(api )?Connect$|^连接$/i }).click();
    await expect(dialog).toBeHidden();
    await expect(app.locator(".ant-layout-header")).toContainText(/Online|在线|已连接/);
    await edit(app, "address", vector.address);
    if (vector.address === "1-2")
      await app.getByRole("button", { name: /^(Expand row|展开第?行)/ }).first().click();
    await readFirst(app, vector.initial);
    if (vector.address === "1-2")
      await expect(
        app.locator('[data-row-key*=":c"] [data-register-cell="data"]:visible'),
      ).toHaveText(["1111", "2222"]);
    await writeFirst(app, vector.value);
    await expect
      .poll(() => frames.slice(0, 2))
      .toEqual([vector.read, vector.write]);
    await edit(app, "data", vector.initial);
    await readFirst(app, vector.value);
    expect(frames.at(-1)).toBe(vector.read);
  });
}
