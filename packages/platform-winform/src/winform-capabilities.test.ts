import { browserCapabilities } from "@mamep2026/domain";
import { describe, expect, it } from "vitest";
import { winformCapabilities } from "./winform-capabilities";

describe("winformCapabilities", () => {
  it("只在 TCP 与保持唤醒两项上偏离浏览器能力，其余保持一致", () => {
    expect(winformCapabilities).toEqual({
      ...browserCapabilities,
      modbusTcp: true,
      keepAwake: true,
    });
  });

  it("如实声明：TCP 与保持唤醒为 true，串口仍为浏览器授权", () => {
    expect(winformCapabilities).toMatchObject({
      modbusRtu: true,
      modbusTcp: true,
      keepAwake: true,
      serialPorts: "browser-picker",
    });
  });

  it("不修改浏览器能力（浏览器 TCP 仍不支持）", () => {
    expect(browserCapabilities.modbusTcp).toBe(false);
    expect(browserCapabilities.keepAwake).toBe(false);
  });

  it("冻结，防止运行时被改写", () => {
    expect(Object.isFrozen(winformCapabilities)).toBe(true);
  });
});
