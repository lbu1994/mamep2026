import { expect, type Frame, type Page } from "@playwright/test";

/** RTU 核对完整帧；TCP 的前两个字节是运行时分配的事务编号。 */
export async function expectCommFrame(
  scope: Page | Frame,
  protocol: "rtu" | "tcp",
  direction: "request" | "response",
  bytes: string,
) {
  const rows = scope.locator(`.comm-log .comm-frame[data-direction="${direction}"]`);
  const expected = protocol === "tcp"
    ? new RegExp(`^[0-9A-F]{2} [0-9A-F]{2} ${bytes}$`)
    : bytes;
  await expect(rows.getByText(expected, { exact: true })).toBeVisible();
}
