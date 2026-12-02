import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TruncatedText } from "./TruncatedText";

/**
 * jsdom 无布局：以 mock 尺寸模拟文字是否被省略号截断。
 * 必须在挂载前设定，因为截断状态在挂载后即测量（见 TruncatedText 注释）。
 */
function mockTruncation(truncated: boolean): void {
  vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(
    truncated ? 200 : 100,
  );
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(100);
}

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("TruncatedText", () => {
  it("未截断时悬停不弹出提示", async () => {
    mockTruncation(false);
    const user = userEvent.setup();
    render(<TruncatedText text="Holding" />);
    await user.hover(screen.getByText("Holding"));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("截断时悬停弹出完整文字", async () => {
    mockTruncation(true);
    const user = userEvent.setup();
    render(<TruncatedText text="HOLDING REGISTERS (R/W)" />);
    await user.hover(screen.getByText("HOLDING REGISTERS (R/W)"));
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "HOLDING REGISTERS (R/W)",
    );
  });

  it("非可聚焦模式：不加入 Tab 序列，也不暴露 aria-label", () => {
    mockTruncation(true);
    render(<TruncatedText text="Name" />);
    const element = screen.getByText("Name");
    expect(element.getAttribute("tabindex")).toBeNull();
    expect(element.getAttribute("aria-label")).toBeNull();
  });

  it("可聚焦模式：暴露完整辅助名称；未截断时 Tab 聚焦不弹提示", async () => {
    mockTruncation(false);
    const user = userEvent.setup();
    render(<TruncatedText text="Sidebar group" focusable />);
    const element = screen.getByLabelText("Sidebar group");
    expect(element.getAttribute("tabindex")).toBe("0");
    await user.tab();
    expect(document.activeElement).toBe(element);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("可聚焦模式：截断时 Tab 聚焦即弹出完整文字（title 在聚焦前已就绪）", async () => {
    mockTruncation(true);
    const user = userEvent.setup();
    render(<TruncatedText text="Sidebar group" focusable />);
    const element = screen.getByLabelText("Sidebar group");
    await user.tab();
    expect(document.activeElement).toBe(element);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Sidebar group",
    );
  });

  it("挂载后不测量也不会因 act 聚焦而误弹出（未截断）", () => {
    mockTruncation(false);
    render(<TruncatedText text="Plain" focusable />);
    act(() => screen.getByLabelText("Plain").focus());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
