import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TruncatedText } from "./TruncatedText";

/**
 * jsdom 无布局：以 mock 尺寸模拟文字是否被省略号截断。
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

  it("可聚焦模式：截断时 Tab 聚焦即弹出完整文字", async () => {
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

  it("首次聚焦前不测量文字宽度，聚焦未截断文字时不弹提示", () => {
    mockTruncation(false);
    const width = vi.spyOn(Element.prototype, "scrollWidth", "get");
    render(<TruncatedText text="Plain" focusable />);
    const element = screen.getByLabelText("Plain");
    expect(width.mock.contexts).not.toContain(element);
    act(() => element.focus());
    expect(width.mock.contexts).toContain(element);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
