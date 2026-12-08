import { describe, expect, it } from "vitest";
import {
  createCodecRegistry,
  registerBasicTablesCodecs,
  type FullFrameCodec,
} from "@mamep2026/communication";
import { createDataTypeResolver } from "@mamep2026/data-conversion";
import {
  PluginRegistry,
  createAddressAliasRegistry,
  createAddressTransformRegistry,
  type PluginContext,
} from "@mamep2026/plugin-api";
import { createPluginSyncRegistries } from "./sync-registries";

const codec: FullFrameCodec = {
  transport: "rtu",
  protocolId: "vendor",
  encodeRead: () => new Uint8Array([1]),
  encodeWrite: () => new Uint8Array([2]),
  decodeResponse: () => ({ ok: true, value: { kind: "write" } }),
  parserFactory: () => ({ push: () => ({ done: false }) }),
  expectedLength: () => ({ normal: 1, exception: 1 }),
};

function setup() {
  const codecs = createCodecRegistry();
  registerBasicTablesCodecs(codecs);
  const coreIds = codecs.list();
  const dataTypes = createDataTypeResolver();
  const transforms = createAddressTransformRegistry();
  const aliases = createAddressAliasRegistry();
  const registry = new PluginRegistry({
    syncRegistries: createPluginSyncRegistries({
      codecRegistry: codecs,
      dataTypeResolver: dataTypes,
      addressTransformRegistry: transforms,
      addressAliasRegistry: aliases,
    }),
  });
  const contexts: PluginContext[] = [];
  const install = (fail = false) =>
    registry.register(
      {
        id: "vendor",
        name: "Vendor",
        version: "1.0.0",
        apiVersion: "0.0",
        description: "Codec lifecycle fixture",
        platform: { web: true, node: true },
        permissions: [],
        contributes: {},
      },
      {
        source: "installed",
        runtime: {
          activate(ctx) {
            contexts.push(ctx);
            expect(ctx.registries.protocol.registerFrame(codec).ok).toBe(true);
            expect(
              ctx.registries.dataType.register("sample", {
                unitCount: 1,
                parse: () => ({ ok: true, value: { units: [1] } }),
                format: (units) => String(units[0]),
              }).ok,
            ).toBe(true);
            expect(
              ctx.registries.addressTransform.register({
                id: "mapped",
                protocol: "rtu",
                apply: (value) => ({ ok: true, value }),
              }).ok,
            ).toBe(true);
            expect(
              ctx.registries.addressAlias.register("alias", {
                format: (value) => ({ ok: true, value: String(value) }),
                parse: (text) => ({ ok: true, value: Number(text) }),
              }).ok,
            ).toBe(true);
            if (fail) throw new Error("activation failed after registration");
          },
        },
      },
    );
  return {
    dataTypes,
    transforms,
    aliases,
    codecs,
    coreIds,
    registry,
    contexts,
    install,
  };
}

describe("plugin codec scopes in the shared host adapter", () => {
  it("keeps pending registrations private and preserves the first owner on collision", async () => {
    const { registry, codecs, dataTypes, transforms, install } = setup();
    install();
    const original = transforms.get("mapped");
    let finish: () => void = () => {
      throw new Error("activation gate was not initialized");
    };
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const result = registry.register(
      {
        id: "second-owner",
        name: "Second",
        version: "1.0.0",
        apiVersion: "0.0",
        description: "",
        platform: { web: true, node: true },
        permissions: [],
        contributes: {},
      },
      {
        runtime: {
          async activate(ctx) {
            expect(ctx.registries.protocol.registerFrame(codec).ok).toBe(false);
            expect(
              ctx.registries.addressTransform.register({
                id: "mapped",
                protocol: "rtu",
                apply: (value) => ({ ok: true, value }),
              }).ok,
            ).toBe(false);
            expect(
              ctx.registries.dataType.register("pending", {
                unitCount: 1,
                parse: () => ({ ok: true, value: { units: [2] } }),
                format: (units) => String(units[0]),
              }).ok,
            ).toBe(true);
            await gate;
            throw new Error("discard staged registration");
          },
        },
      },
    );
    expect(result.ok).toBe(true);
    expect(dataTypes.get("pending")).toBeUndefined();
    finish();
    await registry.waitForActivation("second-owner");
    expect(registry.getLifecycleState("second-owner")).toBe("failed");
    expect(dataTypes.get("pending")).toBeUndefined();
    expect(transforms.get("mapped")).toBe(original);
    expect(codecs.list()).toContain("vendor");
    await registry.dispose();
  });

  it.each(["disable", "uninstall", "dispose"] as const)(
    "revokes codecs on %s without removing core codecs",
    async (action) => {
      const {
        dataTypes,
        transforms,
        aliases,
        codecs,
        coreIds,
        registry,
        contexts,
        install,
      } = setup();
      expect(install().ok).toBe(true);
      const lease = codecs.capture("vendor");
      if (action === "disable") await registry.setEnabled("vendor", false);
      else if (action === "uninstall") registry.unregister("vendor");
      else await registry.dispose();
      expect(codecs.list()).toEqual(coreIds);
      expect(dataTypes.isKnown("sample")).toBe(false);
      expect(transforms.get("mapped")).toBeUndefined();
      expect(aliases.get("alias")).toBeUndefined();
      expect(lease?.isCurrent()).toBe(false);
      expect(contexts[0]?.registries.protocol.registerFrame(codec)).toMatchObject({
        ok: false,
      });
      expect(contexts[0]?.registries).not.toHaveProperty("createCodecScope");
      expect(contexts[0]?.registries.protocol).not.toHaveProperty("dispose");
      await registry.dispose();
    },
  );

  it.each(["enable", "reinstall"] as const)(
    "creates a new generation on %s even for the same codec object",
    async (action) => {
      const { codecs, registry, contexts, install } = setup();
      install();
      const lease = codecs.capture("vendor");
      if (action === "enable") {
        await registry.setEnabled("vendor", false);
        await registry.setEnabled("vendor", true);
      } else {
        registry.unregister("vendor");
        install();
      }
      expect(codecs.get("vendor")).toBe(codec);
      expect(lease?.isCurrent()).toBe(false);
      expect(contexts[0]?.registries.protocol.registerFrame(codec)).toMatchObject({
        ok: false,
      });
      expect(contexts[1]?.registries.protocol.registerFrame(codec).ok).toBe(true);
      await registry.dispose();
    },
  );

  it("removes partially registered codecs after activation failure", async () => {
    const {
      dataTypes,
      transforms,
      aliases,
      codecs,
      coreIds,
      registry,
      contexts,
      install,
    } = setup();
    install(true);
    expect(registry.getLifecycleState("vendor")).toBe("failed");
    expect(codecs.list()).toEqual(coreIds);
    expect(dataTypes.isKnown("sample")).toBe(false);
    expect(transforms.get("mapped")).toBeUndefined();
    expect(aliases.get("alias")).toBeUndefined();
    expect(contexts[0]?.registries.protocol.registerFrame(codec)).toMatchObject({
      ok: false,
    });
    await registry.dispose();
  });
});
