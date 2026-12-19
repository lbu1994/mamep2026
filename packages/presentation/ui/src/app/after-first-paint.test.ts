import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAfterFirstPaint } from "./after-first-paint";

describe("useAfterFirstPaint", () => {
  let paint: FrameRequestCallback | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    paint = undefined;
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        paint = callback;
        return 1;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps content deferred during the paint callback and releases it in the next task", () => {
    const { result } = renderHook(() => useAfterFirstPaint(true));
    expect(result.current).toBe(false);
    expect(paint).toBeDefined();
    act(() => paint?.(0));
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(0));
    expect(result.current).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases hidden-tab content even when no animation frame is delivered", () => {
    const { result } = renderHook(() => useAfterFirstPaint(true));
    act(() => vi.advanceTimersByTime(100));
    expect(result.current).toBe(true);
    expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels pending work when disabled before the next task", () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useAfterFirstPaint(enabled),
      { initialProps: { enabled: true } },
    );
    act(() => paint?.(0));
    rerender({ enabled: false });
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(100));
    expect(result.current).toBe(false);
    rerender({ enabled: true });
    act(() => paint?.(0));
    act(() => vi.advanceTimersByTime(0));
    expect(result.current).toBe(true);
  });
});
