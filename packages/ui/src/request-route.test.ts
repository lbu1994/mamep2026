import { describe, expect, it, vi } from "vitest";
import type { CommProperties } from "./host";
import {
  requestProtocolResolver,
  requestRouteForSheet,
  requestRouteForToolbarAction,
  sheetWriteDisabled,
} from "./request-route";
import { makeHost } from "./test/make-app-host";

const TCP_PROPERTIES: CommProperties = {
  protocol: "tcp",
  portLabel: "127.0.0.1:1502",
  unitId: 1,
  baudRate: 0,
  dataBits: 8,
  stopBits: 1,
  parity: "none",
  flowControl: "off",
  timeoutMs: 1000,
  retryCount: 1,
  connectionState: "connected",
};

describe("requestRouteForSheet", () => {
  it("copies Electron TCP transform parameters without sharing the sheet object", () => {
    const { host } = makeHost({}, { platform: "electron" });
    vi.mocked(host.getCommProperties).mockReturnValue(TCP_PROPERTIES);
    const parameters = { offset: 10 };
    const route = requestRouteForSheet(host, {
      type: "holding-register",
      slaveAddress: 7,
      addressTransform: { transformId: "offset", enabled: true, parameters },
    });
    parameters.offset = 20;
    expect(route).toEqual({
      unitAddress: 7,
      protocol: "tcp",
      addressTransform: {
        transformId: "offset",
        enabled: true,
        parameters: { offset: 10 },
      },
    });
  });
  it("captures the owning sheet address and resolved codec protocol", () => {
    const { host } = makeHost({
      protocolExtensions: ["modbus-basic-tables:coil"],
    });
    expect(
      requestRouteForSheet(host, {
        type: "coil",
        slaveAddress: 7,
      }),
    ).toEqual({
      unitAddress: 7,
      protocol: "modbus-basic-tables:coil",
      addressTransform: null,
    });
  });

  it("uses RTU for the core holding-register table", () => {
    const { host } = makeHost();
    expect(
      requestRouteForSheet(host, {
        type: "holding-register",
        slaveAddress: 3,
      }),
    ).toEqual({ unitAddress: 3, protocol: "rtu", addressTransform: null });
  });

  it("uses the active TCP protocol for the core holding-register table", () => {
    const { host } = makeHost();
    vi.mocked(host.getCommProperties).mockReturnValue(TCP_PROPERTIES);

    expect(
      requestRouteForSheet(host, {
        type: "holding-register",
        slaveAddress: 9,
      }),
    ).toEqual({ unitAddress: 9, protocol: "tcp", addressTransform: null });
    expect(requestProtocolResolver(host)("holding-register")).toBe("tcp");
  });

  it("keeps codec protocol IDs independent from the transport protocol", () => {
    const { host } = makeHost({
      protocolExtensions: ["modbus-basic-tables:coil"],
    });
    vi.mocked(host.getCommProperties).mockReturnValue(TCP_PROPERTIES);

    expect(
      requestRouteForSheet(host, {
        type: "coil",
        slaveAddress: 4,
      }),
    ).toEqual({
      unitAddress: 4,
      protocol: "modbus-basic-tables:coil",
      addressTransform: null,
    });
  });
});

describe("sheetWriteDisabled", () => {
  const contribution = {
    pluginId: "example-plugin",
    payload: {
      id: "ulim-register",
      protocolId: "example-plugin",
      titleKey: "plugins.exampleTableTypeTitle",
      writeDisabled: true,
    },
  };

  it("插件表声明 writeDisabled 时为 true", () => {
    const { host } = makeHost();
    vi.spyOn(host.pluginRegistry!, "getContributions").mockReturnValue([
      contribution,
    ] as never);
    expect(
      sheetWriteDisabled(host, { type: "example-plugin:ulim-register" }),
    ).toBe(true);
    expect(sheetWriteDisabled(host, { type: "holding-register" })).toBe(false);
    expect(sheetWriteDisabled(host, { type: "example-plugin:other" })).toBe(
      false,
    );
  });

  it("未声明 writeDisabled 时为 false", () => {
    const { host } = makeHost();
    vi.spyOn(host.pluginRegistry!, "getContributions").mockReturnValue([
      {
        pluginId: "example-plugin",
        payload: {
          id: "ulim-register",
          protocolId: "example-plugin",
          titleKey: "plugins.exampleTableTypeTitle",
        },
      },
    ] as never);
    expect(
      sheetWriteDisabled(host, { type: "example-plugin:ulim-register" }),
    ).toBe(false);
  });
});

describe("requestRouteForToolbarAction", () => {
  it("未声明目标表：按当前连接的标准 Modbus 路由执行并丢弃表级变换", () => {
    const { host } = makeHost({
      protocolExtensions: ["modbus-basic-tables:coil"],
    });
    expect(
      requestRouteForToolbarAction(
        host,
        {
          type: "coil",
          slaveAddress: 7,
          addressTransform: { transformId: "offset", enabled: true },
        },
        {},
      ),
    ).toEqual({ unitAddress: 7, protocol: "rtu", addressTransform: null });
  });

  it("未声明目标表：使用当前 TCP 连接协议", () => {
    const { host } = makeHost();
    vi.mocked(host.getCommProperties).mockReturnValue(TCP_PROPERTIES);

    expect(
      requestRouteForToolbarAction(
        host,
        { type: "input-register", slaveAddress: 3, addressTransform: null },
        {},
      ),
    ).toEqual({ unitAddress: 3, protocol: "tcp", addressTransform: null });
  });

  it("声明目标表：仍按表类型解析协议", () => {
    const { host } = makeHost({
      protocolExtensions: ["modbus-basic-tables:coil"],
    });
    expect(
      requestRouteForToolbarAction(
        host,
        { type: "coil", slaveAddress: 4, addressTransform: null },
        { targetTableTypes: ["coil"] },
      ),
    ).toEqual({
      unitAddress: 4,
      protocol: "modbus-basic-tables:coil",
      addressTransform: null,
    });
  });

  it("声明单一目标表：仍按表类型解析协议", () => {
    const { host } = makeHost();
    expect(
      requestRouteForToolbarAction(
        host,
        { type: "holding-register", slaveAddress: 5, addressTransform: null },
        { targetTableType: "holding-register" },
      ),
    ).toEqual({ unitAddress: 5, protocol: "rtu", addressTransform: null });
  });
});
