import { describe, expect, it } from "vitest";
import { points, visible } from "./series";
import { display, raw, type Channel } from "./channels";

const channel: Channel = {
  id: "a",
  rowId: "a",
  address: 100,
  quantity: 1,
  name: "Amp",
  type: "signed",
  unit: "A",
  order: undefined,
  scalar: false,
  color: 1,
  enabled: true,
  visible: true,
  group: 1,
  scale: 0.1,
  offset: 10,
  digits: 1,
};
const rows = [0, 10, 600, 1, -200, 20, null, 50, 60].map((numeric, index) => ({
  no: index + 1,
  timestamp: 1000 + index,
  elapsed: index,
  duration: 1,
  gap: index === 8,
  cells: new Map([["a", { numeric, words: [numeric ?? 0], requestId: "req" + index }]]),
}));
describe("Trace plot", () => {
  it("preserves extrema in time order and splits paths at failures and pauses", () => {
    const data = points(rows, "elapsed", { start: 0, end: 10 }, 1, channel);
    expect(data.paths.map((path) => path.map((p) => p.order))).toEqual([[1, 3, 5, 6], [8], [9]]);
    expect(data.min).toBe(-10);
    expect(data.max).toBe(70);
  });
  it("uses the time axis for inclusive bounds and keeps raw words independent of scaling", () => {
    expect(visible(rows, "timestamp", { start: 1002, end: 1005 }).map((r) => r.no)).toEqual([3, 4, 5, 6]);
    const cell = rows[2]?.cells.get("a");
    expect(raw(cell)).toBe("0x0258");
    expect(display(channel, cell)).toBe("70.0");
    expect(display(channel, rows[6]?.cells.get("a"))).toBe("--");
  });
});
