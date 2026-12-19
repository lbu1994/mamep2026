import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { initI18n } from "./i18n";
import { AppStartupBootstrap } from "./startup";

beforeEach(() => {
  initI18n();
});

describe("AppStartupBootstrap", () => {
  it("装配时只显示加载提示，品牌随真实侧栏出现", () => {
    render(<AppStartupBootstrap />);

    expect(screen.getByRole("status").textContent).toBe("Starting…");
    expect(screen.getByRole("status").querySelector("svg")).toBeNull();
    expect(screen.getByTestId("app-startup")).toBeTruthy();
  });

  it("带无障碍标注（role=status + aria-live，供屏幕阅读器播报）", () => {
    render(<AppStartupBootstrap />);

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.getAttribute("aria-label")).toBe("Starting…");
  });
});
