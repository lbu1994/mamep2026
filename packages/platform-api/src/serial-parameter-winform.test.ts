import { describe, expect, it } from "vitest";
import { createDefaultRtuProfile, type RtuConnectionProfile } from "@mamep2026/domain";
import { serialParameterSupport, validatePlatformSerialParameters } from "./serial-parameter-support";

describe("WinForm 串口参数（与 Web Serial 同一适配器限制）", () => {
  it("适配器限制与浏览器一致", () => {
    expect(serialParameterSupport.winform).toEqual(serialParameterSupport.browser);
  });

  it("默认 RTU 参数在 WinForm 上通过校验", () => {
    expect(validatePlatformSerialParameters(createDefaultRtuProfile(), "winform").ok).toBe(true);
  });

  it("XON/XOFF 与浏览器一样被拒绝（打开端口前校验）", () => {
    const profile: RtuConnectionProfile = { ...createDefaultRtuProfile(), flowControl: "xon-xoff" };

    expect(validatePlatformSerialParameters(profile, "winform").ok).toBe(false);
    expect(validatePlatformSerialParameters(profile, "browser").ok).toBe(false);
  });
});
