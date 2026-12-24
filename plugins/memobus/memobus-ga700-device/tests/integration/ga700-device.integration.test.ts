import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createPluginIntegrity,
  isDeviceOnly,
  packageContent,
  parsePluginJson,
  verifyPluginIntegrity,
  type PluginManifest,
  type PluginResource,
} from "@mamep2026/plugin-api/host";
import {
  deviceIssues,
  deviceSummary,
  packageDevices,
  parseDevice,
} from "@mamep2026/plugin-api/devices";
import { createDataTypeResolver } from "@mamep2026/data-conversion";
import {
  createEmptyRow,
  createRegisterSheet,
  deviceText as renderDeviceText,
} from "@mamep2026/domain";
import {
  applyDefinition,
  buildDeviceIndex,
  commitAddress,
  matchSheet,
} from "@mamep2026/register-table";
import { createPluginTestHarness } from "@mamep2026/test-kit/plugin";

const root = new URL("../../", import.meta.url);
const manifest = JSON.parse(
  readFileSync(new URL("manifest.json", root), "utf8"),
) as PluginManifest;
const deviceText = readFileSync(new URL("ga700.device.json", root), "utf8");
const resources: PluginResource[] = [
  { path: "ga700.device.json", type: "json", encoding: "utf-8", content: deviceText },
];
const hash = async (content: string) =>
  createHash("sha256").update(content).digest("hex");

async function installablePackage() {
  const integrity = await createPluginIntegrity(
    packageContent(manifest, resources),
    hash,
  );
  const text = JSON.stringify({
    format: "mamep-plugin",
    schemaVersion: 0,
    manifest,
    resources,
    integrity,
  });
  const parsed = parsePluginJson(text);
  if (!parsed.ok) throw new Error(parsed.error.technicalMessage);
  return { parsed: parsed.value, integrity };
}

describe("memobus-ga700-device package", () => {
  it("is a valid device-only plugin package with no executable surface", async () => {
    const { parsed, integrity } = await installablePackage();
    expect(manifest.id).toBe("memobus-ga700-device");
    expect(manifest.permissions).toEqual([]);
    expect(manifest.entry).toBeUndefined();
    expect(manifest.executionRequirements).toBeUndefined();
    expect(manifest.contributes.deviceDescriptions).toEqual([
      { source: "ga700.device.json" },
    ]);
    expect(isDeviceOnly(parsed.manifest, parsed.resources)).toBe(true);
    expect(
      await verifyPluginIntegrity(
        { manifest: parsed.manifest, resources: parsed.resources, integrity },
        hash,
      ),
    ).toEqual({ ok: true, value: undefined });
    const devices = packageDevices(parsed.manifest, parsed.resources ?? []);
    expect([...devices.keys()]).toEqual(["ga700"]);
    expect(devices.get("ga700")?.source).toBe(deviceText);
    expect(deviceSummary(resources[0]!).types).toEqual([
      "holding-register",
      "memobus-reg-non-contiguous-rw:holding-register",
      "memobus-new-reg-contiguous-rw:new-register",
      "memobus-new-reg-non-contiguous-rw:parameter-register",
      "memobus-new-reg-default-r:default-register",
      "memobus-new-reg-llim-r:llim-register",
      "memobus-new-reg-ulim-r:ulim-register",
      "memobus-new-reg-dec-point-pos-r:decpt-register",
    ]);
  });

  it("registers, enables and disables its device contribution", async () => {
    const { parsed, integrity } = await installablePackage();
    const fixture = createPluginTestHarness();
    const contributions = () =>
      fixture.registry.getContributions<{ source: string }>(
        "deviceDescriptions",
      );
    try {
      const registered = fixture.registry.register(parsed.manifest, {
        source: "installed",
        resources: parsed.resources ?? resources,
        integrity,
      });
      expect(registered.ok).toBe(true);
      expect(contributions()).toEqual([
        expect.objectContaining({
          pluginId: "memobus-ga700-device",
          payload: { source: "ga700.device.json" },
        }),
      ]);
      expect(
        fixture.registry
          .getResources("memobus-ga700-device")
          ?.map((item) => item.path),
      ).toEqual(["ga700.device.json"]);
      expect(fixture.registry.getRuntime("memobus-ga700-device")).toBeUndefined();
      await fixture.registry.setEnabled("memobus-ga700-device", false);
      expect(contributions()).toEqual([]);
      await fixture.registry.setEnabled("memobus-ga700-device", true);
      expect(contributions()).toHaveLength(1);
      expect(fixture.registry.unregister("memobus-ga700-device").ok).toBe(true);
      expect(contributions()).toEqual([]);
    } finally {
      await fixture.dispose();
    }
  });
});

describe("ga700 device content", () => {
  const device = parseDevice(deviceText);

  it("passes host validation and covers the manual plus supplements", () => {
    expect(deviceIssues(device)).toEqual([]);
    expect(device.publisher).toBe("yaskawa");
    expect(device.id).toBe("ga700");
    expect(device.version).toBe("1.44.1");
    const registers = device.addressSpaces.memobus?.registers ?? [];
    expect(registers.length).toBeGreaterThan(1300);
    expect(new Set(registers.map((item) => item.id)).size).toBe(
      registers.length,
    );
    expect(new Set(registers.map((item) => String(item.address))).size).toBe(
      registers.length,
    );
    const ids = new Set(registers.map((item) => item.id));
    for (const id of [
      "a1-02",
      "b5-07",
      "b5-17",
      "c1-01",
      "u1-12",
      "l9-37",
      "na-04",
      "cmd-0001",
      "mon-0020",
    ])
      expect(ids.has(id), id).toBe(true);
    expect(ids.has("q1-01")).toBe(false);
    expect(ids.has("r1-01")).toBe(false);
  });

  it("derives the memobus-parameter space with the new numbering", () => {
    const space = device.addressSpaces["memobus-parameter"];
    expect(space?.tableTypes).toEqual([
      "memobus-new-reg-contiguous-rw:new-register",
      "memobus-new-reg-non-contiguous-rw:parameter-register",
      "memobus-new-reg-default-r:default-register",
      "memobus-new-reg-llim-r:llim-register",
      "memobus-new-reg-ulim-r:ulim-register",
      "memobus-new-reg-dec-point-pos-r:decpt-register",
    ]);
    const registers = space?.registers ?? [];
    expect(registers).toHaveLength(1253);
    const byId = new Map(registers.map((item) => [item.id, item]));
    expect(byId.get("prm-a1-01")?.address).toBe("0x044D");
    expect(byId.get("prm-a1-02")?.address).toBe("0x044E");
    expect(byId.get("prm-c1-01")?.address).toBe("0x0C1D");
    expect(byId.get("prm-na-04")?.address).toBe("0xABE4");
    expect(byId.get("prm-u1-01")?.address).toBe("0x526D");
    expect(byId.get("prm-a1-02")?.name).toEqual({
      "zh-CN": "A1-02: 控制模式的选择",
      "en-US": "A1-02: Control Method Selection",
    });
    expect(
      registers.some(
        (item) =>
          item.id.startsWith("prm-cmd-") || item.id.startsWith("prm-mon-"),
      ),
    ).toBe(false);
    const allIds = Object.values(device.addressSpaces).flatMap((s) =>
      s.registers.map((item) => item.id),
    );
    expect(new Set(allIds).size).toBe(allIds.length);
    const tableModes: Record<
      string,
      {
        definitionMode: "value" | "identity";
        layout: { bits: 16; stride: 1; defaultDataType?: string };
      }
    > = {};
    for (const key of space?.tableTypes ?? [])
      tableModes[key] =
        key === "memobus-new-reg-dec-point-pos-r:decpt-register"
          ? {
              definitionMode: "identity",
              layout: { bits: 16, stride: 1, defaultDataType: "unsigned" },
            }
          : {
              definitionMode: "value",
              layout: { bits: 16, stride: 1 },
            };
    for (const [key, table] of Object.entries(tableModes))
      expect(
        deviceIssues(device, {
          table: (id) =>
            id === key
              ? {
                  layout: table.layout,
                  hiddenTypeOptions: [
                    "string",
                    "bool",
                    "float",
                    "unix-timestamp",
                  ],
                  definitionMode: table.definitionMode,
                }
              : undefined,
        }),
      ).toEqual([]);
    const index = buildDeviceIndex(
      device,
      "memobus-ga700-device",
      {
        type: "memobus-new-reg-contiguous-rw:new-register",
        definitionMode: "value",
      },
      "zh-CN",
    );
    expect(index.items).toHaveLength(1253);
    expect(index.byAddress.get(0x044e)?.name).toBe("A1-02: 控制模式的选择");
    expect(index.byAddress.get(0x0c1d)).toMatchObject({
      name: "C1-01: 加速时间1",
      dataType: "unsigned-0.1",
    });
    const decptIndex = buildDeviceIndex(
      device,
      "memobus-ga700-device",
      {
        type: "memobus-new-reg-dec-point-pos-r:decpt-register",
        addressLayout: { bits: 16, stride: 1, defaultDataType: "unsigned" },
        definitionMode: "identity",
      },
      "zh-CN",
    );
    expect(decptIndex.items).toHaveLength(1253);
    const decptItem = decptIndex.byAddress.get(0x044e);
    expect(decptItem).toMatchObject({
      name: "A1-02: 控制模式的选择",
      dataType: "unsigned",
      count: 1,
    });
    expect(decptItem?.register.unit).toBeUndefined();
    expect(decptItem?.register.scale).toBeUndefined();
    expect(decptItem?.register.enum).toBeUndefined();
    expect(decptItem?.register.min).toBeUndefined();
    expect(decptItem?.register.bits).toBeUndefined();
    expect(decptItem?.register.documentationId).toBe("doc-a1-02");
    expect(decptIndex.search("C1-01").some((item) => item.register.id === "prm-c1-01")).toBe(
      true,
    );
  });

  it("reconciles manual errors and extracts typed references", () => {
    const registers = device.addressSpaces.memobus?.registers ?? [];
    const byId = new Map(registers.map((item) => [item.id, item]));
    expect(byId.get("b5-07")).toMatchObject({
      address: "0x01AB",
      name: {
        "zh-CN": "b5-07: PID偏置调整",
        "en-US": "b5-07: PID Offset Adjustment",
      },
    });
    expect(byId.get("b5-17")).toMatchObject({
      address: "0x01B5",
      name: {
        "zh-CN": "b5-17: PID指令用加减速时间",
        "en-US": "b5-17: PID Accel/Decel Time",
      },
    });
    expect(byId.get("u1-01")?.name).toEqual({
      "zh-CN": "U1-01: 频率指令",
      "en-US": "U1-01: Frequency Reference",
    });
    expect(byId.get("a1-02")).toMatchObject({
      address: "0x0102",
      dataType: "uint16",
      min: 0,
      max: 8,
      default: 2,
    });
    expect(Object.keys(byId.get("a1-02")?.enum ?? {})).toEqual([
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
    expect(byId.get("c1-01")).toMatchObject({
      address: "0x0200",
      dataType: "uint16",
      scale: 0.1,
      unit: "s",
      min: 0,
      max: 6000,
      default: 10,
    });
    expect(byId.get("u1-12")?.address).toBe("0x004B");
    expect(registers.filter((item) => item.address === "0x004B")).toHaveLength(1);
    expect(byId.get("cmd-0001")?.bits?.some((bit) => bit.bit === 0)).toBe(true);
    expect(byId.get("cmd-15c0")?.bits).toHaveLength(3);
    expect(byId.get("l9-37")).toMatchObject({ address: "0x0D49", max: 2 });
    expect(byId.get("na-04")).toMatchObject({
      address: "0x1BF5",
      dataType: "int16",
      min: -20,
      max: 0,
    });
  });

  it("links per-register documentation and the five supplements", () => {
    const docs = new Map(
      (device.documentation ?? []).map((doc) => [doc.id, doc]),
    );
    const byId = new Map(
      (device.addressSpaces.memobus?.registers ?? []).map((item) => [
        item.id,
        item,
      ]),
    );
    const a1 = byId.get("a1-02");
    expect(a1?.documentationId).toBe("doc-a1-02");
    const a1Doc = docs.get("doc-a1-02");
    expect(a1Doc?.title).toBe("A1-02: 控制模式的选择");
    expect(a1Doc?.markdown).toContain("无PG V/f 控制(V/f)");
    expect(a1Doc?.markdown).not.toContain("<table");
    const l9Id = byId.get("l9-37")?.documentationId;
    expect(l9Id).toBeTruthy();
    const l9 = docs.get(l9Id ?? "");
    expect(l9?.markdown).toContain("补充说明 PRG 01044");
    for (const prg of ["01038", "01040", "01041", "01043", "01044"])
      expect(docs.has("doc-prg-" + prg), prg).toBe(true);
  });

  it("localizes names, descriptions, enums, bits and categories to en-US", () => {
    const registers = device.addressSpaces.memobus?.registers ?? [];
    const byId = new Map(registers.map((item) => [item.id, item]));
    const cjk = /[\u4e00-\u9fff]/;
    const en = (value: Parameters<typeof renderDeviceText>[0]) =>
      renderDeviceText(value, "en-US", device.defaultLanguage);
    for (const register of registers) {
      expect(register.name).toMatchObject({
        "zh-CN": expect.any(String),
        "en-US": expect.any(String),
      });
      expect(cjk.test(en(register.name)), register.id).toBe(false);
      if (typeof register.description === "object")
        expect(cjk.test(en(register.description)), register.id).toBe(false);
      for (const value of Object.values(register.enum ?? {}))
        expect(value).toMatchObject({ "en-US": expect.any(String) });
      for (const bit of register.bits ?? [])
        expect(bit.name).toMatchObject({ "en-US": expect.any(String) });
    }
    const categories: string[] = [];
    const walk = (nodes: typeof device.categories) => {
      for (const node of nodes ?? []) {
        expect(node.name).toMatchObject({ "en-US": expect.any(String) });
        expect(cjk.test(en(node.name)), node.id).toBe(false);
        categories.push(node.id);
        walk(node.children);
      }
    };
    walk(device.categories);
    expect(categories.length).toBe(85);
    expect(en(byId.get("a1-02")?.name)).toBe("A1-02: Control Method Selection");
    expect(en(byId.get("c1-01")?.name)).toBe("C1-01: Acceleration Time 1");
    expect(en(byId.get("l9-37")?.name)).toBe(
      "L9-37: Overcurrent Detection 1 (HC1) Operation Selection",
    );
    expect(en(byId.get("na-04")?.name)).toBe(
      "nA-04: Output Voltage Limit q-Axis Current Reference Switching Width",
    );
    expect(byId.get("a1-02")?.description).toEqual({
      "zh-CN": "根据所用电机的类型和用途选择控制方式。",
      "en-US": "Sets the control method for the drive application and the motor.",
    });
    expect(byId.get("a1-02")?.enum).toMatchObject({
      "0": { "zh-CN": "无PG V/f 控制(V/f)", "en-US": "V/f Control" },
      "8": { "zh-CN": "EZ矢量控制(EZOLV)", "en-US": "EZ Vector Control" },
    });
    expect(en(byId.get("l9-30")?.enum?.["1"])).toContain(
      "automatically reduces carrier frequency",
    );
    expect(en(byId.get("cmd-0001")?.bits?.[0]?.name)).toContain("Forward run");
    expect(byId.get("cmd-0001")?.name).toEqual({
      "zh-CN": "运行指令、多功能输入指令",
      "en-US": "Run command, multi-function input command",
    });
    expect(device.description).toMatchObject({
      "zh-CN": expect.stringContaining("SICP C710617 06F"),
      "en-US": expect.stringContaining("SIEP C710617 06E"),
    });
  });
});

describe("ga700 device binding", () => {
  const device = parseDevice(deviceText);
  const resolver = createDataTypeResolver();
  const index = buildDeviceIndex(
    device,
    "memobus-ga700-device",
    { type: "holding-register", definitionMode: "value" },
    "zh-CN",
  );

  it("indexes registers, bits and search terms", () => {
    expect(index.byAddress.get(0x0102)?.name).toBe("A1-02: 控制模式的选择");
    expect(index.byAddress.get(0x0102)?.dataType).toBe("unsigned");
    expect(index.byAddress.get(0x0200)).toMatchObject({
      name: "C1-01: 加速时间1",
      dataType: "unsigned-0.1",
    });
    expect(index.byAddress.get(0x0200)?.register.unit).toBe("s");
    expect(index.byAddress.get(0x0001)).toMatchObject({
      dataType: "binary",
      binaryWords: true,
    });
    expect(index.search("A1-02").some((item) => item.register.id === "a1-02")).toBe(
      true,
    );
    expect(index.search("频率指令").length).toBeGreaterThan(0);
  });

  it("matches holding-register rows without touching communication", () => {
    const sheet = createRegisterSheet("GA700", 0, "holding-register");
    const emptyRow = createEmptyRow("holding-register");
    const committed = commitAddress(emptyRow, "0102", "hex");
    expect(committed.ok).toBe(true);
    if (!committed.ok) throw new Error(committed.error.technicalMessage);
    const [matched] = matchSheet(
      { ...sheet, rows: [committed.value] },
      index,
      resolver,
      "all",
    ).rows;
    expect(matched).toMatchObject({
      name: "A1-02: 控制模式的选择",
      dataType: "unsigned",
      definition: { id: "a1-02" },
    });
    const accelCommit = commitAddress(createEmptyRow("holding-register"), "0200", "hex");
    if (!accelCommit.ok) throw new Error(accelCommit.error.technicalMessage);
    const item = index.byAddress.get(0x0200);
    if (!item) throw new Error("Missing C1-01");
    const accel = applyDefinition(sheet, accelCommit.value, item, index, resolver);
    expect(accel).toMatchObject({
      name: "C1-01: 加速时间1",
      dataType: "unsigned-0.1",
      definition: { id: "c1-01", unit: "s" },
    });
    const bitItem = index.byAddress.get(0x0001);
    if (!bitItem) throw new Error("Missing command register");
    const bitRow = applyDefinition(
      sheet,
      createEmptyRow("holding-register"),
      bitItem,
      index,
      resolver,
    );
    expect(
      bitRow.bitNames?.[0]?.some((name) => name.includes("正转运行")),
    ).toBe(true);
  });
});

describe("ga700 device English localization binding", () => {
  const device = parseDevice(deviceText);
  const resolver = createDataTypeResolver();
  const index = buildDeviceIndex(
    device,
    "memobus-ga700-device",
    { type: "holding-register", definitionMode: "value" },
    "en-US",
  );

  it("uses English names, descriptions and enums for an English table", () => {
    expect(index.byAddress.get(0x0102)).toMatchObject({
      name: "A1-02: Control Method Selection",
      dataType: "unsigned",
    });
    expect(index.byAddress.get(0x0102)?.description).toContain(
      "Sets the control method for the drive application and the motor.",
    );
    expect(index.byAddress.get(0x0102)?.description).toContain(
      "0: V/f Control",
    );
    expect(index.byAddress.get(0x0200)).toMatchObject({
      name: "C1-01: Acceleration Time 1",
      dataType: "unsigned-0.1",
    });
    expect(index.byAddress.get(0x0040)?.name).toBe("U1-01: Frequency Reference");
    expect(
      index.search("Acceleration Time").some((item) => item.register.id === "c1-01"),
    ).toBe(true);
  });

  it("matches English rows and bit labels", () => {
    const sheet = createRegisterSheet("GA700", 0, "holding-register");
    const committed = commitAddress(
      createEmptyRow("holding-register"),
      "0102",
      "hex",
    );
    if (!committed.ok) throw new Error(committed.error.technicalMessage);
    const [matched] = matchSheet(
      { ...sheet, rows: [committed.value] },
      index,
      resolver,
      "all",
    ).rows;
    expect(matched).toMatchObject({
      name: "A1-02: Control Method Selection",
      dataType: "unsigned",
      definition: { id: "a1-02" },
    });
    const bitItem = index.byAddress.get(0x0001);
    if (!bitItem) throw new Error("Missing command register");
    const bitRow = applyDefinition(
      sheet,
      createEmptyRow("holding-register"),
      bitItem,
      index,
      resolver,
    );
    expect(
      bitRow.bitNames?.[0]?.some((name) => name.includes("Forward run")),
    ).toBe(true);
    expect(
      bitRow.bitNames?.[0]?.some((name) => name.includes("Multi-function input 8")),
    ).toBe(true);
  });
});
