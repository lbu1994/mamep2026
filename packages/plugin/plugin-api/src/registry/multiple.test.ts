import { expect, it } from "vitest";
import { createRegisterSheet, ok } from "@mamep2026/domain";
import {
  PluginRegistry,
  ContributionPointRegistry,
  BUILTIN_CONTRIBUTION_POINTS,
  createUnavailableSyncRegistries,
  createDataTypeRegistry,
  createAddressTransformRegistry,
  type SyncContributionContext,
} from "../host";

it("publishes multiple protocols, shared tables, transforms and types in a revocable scope", async () => {
  const points = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS) points.registerPoint(point);
  const registry = new PluginRegistry({
    contributionRegistry: points,
    syncRegistries: {
      ...createUnavailableSyncRegistries(),
      dataType: createDataTypeRegistry(),
      addressTransform: createAddressTransformRegistry(),
      createCodecScope: () => ({
        list: () => [],
        register: () => ok(undefined),
        dispose() {},
      }),
    },
  });
  const ids = ["first", "second"];
  const tableTypes = ["a", "b", "c", "missing"].map((id, i) => ({
    id,
    protocolId: i === 3 ? "missing" : i === 2 ? "second" : "first",
    titleKey: id,
    definitionMode: "value",
  }));
  let context: SyncContributionContext | undefined;
  const manifest = {
    id: "sample",
    name: "Sample",
    version: "1",
    description: "",
    apiVersion: "0.0",
    platform: { web: true, node: true },
    contributes: {
      protocols: ids.map((protocolId) => ({
        protocolId,
        framing: "modbus-pdu",
        titleKey: protocolId,
      })),
      tableTypes: [
        ...tableTypes,
        {
          id: "no-type",
          titleKey: "missing",
          protocolId: "first",
          definitionMode: "value",
          addressLayout: {
            bits: 16,
            stride: 1,
            defaultDataType: "unregistered",
          },
        },
      ],
      commands: [
        { id: "run", scope: "device", operation: "read", titleKey: "run" },
      ],
      menus: [
        { command: "missing", location: "table.toolbar" },
        { command: "run", location: "table.toolbar" },
      ],
      dataTypes: ids.map((id) => ({ id, titleKey: id })),
      addressTransforms: ids.map((id) => ({ id, protocol: id })),
    },
  };
  registry.register(manifest, {
    runtime: {
      activate(ctx) {
        context = ctx;
        for (const id of ids) {
          ctx.registries.protocol.registerPdu({
            protocolId: id,
            transport: "modbus",
            encodeRead: () => new Uint8Array(),
            encodeWrite: () => new Uint8Array(),
            responseLength: () => [],
            decodeResponse: () => ok({ kind: "write" }),
          });
          ctx.registries.dataType.register(id, {
            unitCount: 1,
            parse: () => ok({ units: [0] }),
            format: () => "",
          });
          ctx.registries.addressTransform.register({
            id,
            protocol: id,
            apply: (v) => ok(v),
          });
        }
      },
    },
  });
  expect(registry.getContributions("tableTypes")).toHaveLength(3);
  expect(
    registry
      .getLoadErrors()
      .some((e) => e.message.includes("protocol: missing")),
  ).toBe(true);
  expect(
    registry.getLoadErrors().some((e) => e.message.includes("no-type")),
  ).toBe(true);
  expect(registry.getContributions("menus")[0]?.payload).toEqual([
    { command: "run", location: "table.toolbar" },
  ]);
  for (const key of ["protocols", "dataTypes", "addressTransforms"])
    expect(registry.getContributions(key)).toHaveLength(2);
  expect(
    registry.getContributions("addressTransforms")[0]?.payload,
  ).toMatchObject({ id: "sample:first", protocol: "sample:first" });
  expect(
    context?.registries.addressTransform.get("sample:first")?.protocol,
  ).toBe("sample:first");
  for (const id of ["a", "b", "c"])
    expect(
      registry.storedSheetStatus(
        createRegisterSheet(id, 0, "sample:" + id),
        structuredClone,
      ),
    ).toBe("available");
  expect(
    context?.registries.dataType.register("undeclared", {
      unitCount: 1,
      parse: () => ok({ units: [0] }),
      format: () => "",
    }).ok,
  ).toBe(false);
  await registry.setEnabled("sample", false);
  for (const key of Object.keys(manifest.contributes))
    expect(registry.getContributions(key)).toEqual([]);
  await registry.setEnabled("sample", true);
  expect(registry.getContributions("tableTypes")).toHaveLength(3);
  await registry.dispose();
});
