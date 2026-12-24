import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  deviceIssues,
  parseDevice,
  deviceJsonSchema,
  devicePackage,
  packageDevices,
} from "./index";
import { isDeviceOnly } from "../resources/resources";
import { parsePluginJson } from "../manifest/plugin-package";
const read = (path: string) =>
  readFileSync(
    new URL("../../../../../docs/ref/" + path, import.meta.url),
    "utf8",
  );
const sample = (id: string) => read("device-examples/" + id + ".device.json");
describe("Device files", () => {
  it("keeps the editor schema aligned", () =>
    expect(deviceJsonSchema()).toEqual(
      JSON.parse(read("device-description.schema.json")),
    ));
  it.each(["meter", "motor-monitor", "shared-map", "vendor-meter"])(
    "installs %s as inert JSON",
    async (id) => {
      const source = sample(id);
      const pkg = await devicePackage(source, async () => "0".repeat(64));
      expect(parsePluginJson(JSON.stringify(pkg)).ok).toBe(true);
      expect(isDeviceOnly(pkg.manifest, pkg.resources)).toBe(true);
      expect(pkg.manifest.id).toBe("device-demo--" + id);
      expect(
        packageDevices(pkg.manifest, pkg.resources ?? []).get(id)?.source,
      ).toBe(source);
    },
  );
  it("rejects duplicate keys before decoding", () =>
    expect(() => parseDevice('{"1":"a","\\u0031":"b"}')).toThrow(
      "Duplicate JSON key",
    ));
  it("reports all conflicting fields", () => {
    const d = parseDevice(sample("meter")),
      space = d.addressSpaces.main;
    if (!space) throw Error();
    space.registers.push({
      id: "status",
      address: "0x03E8",
      name: "Conflict",
      dataType: "float32",
      count: 1,
      categories: ["bad"],
      enumRef: "missing",
      bits: [
        { name: "a", bit: 1 },
        { name: "b", bit: 1 },
      ],
    });
    const issues = deviceIssues(d)
      .map((e) => e.message)
      .join(" ");
    for (const error of [
      "Duplicate ID",
      "overlap",
      "Unknown category",
      "width",
      "Overlapping bit",
    ])
      expect(issues).toContain(error);
  });
  it("checks incompatible known tables and delayed dependencies", () => {
    const d = parseDevice(sample("vendor-meter"));
    expect(deviceIssues(d, { units: () => 2 })[0]?.message).toContain("width");
    expect(
      deviceIssues(d, {
        table: () => ({
          allowedTypeOptions: ["bool"],
          definitionMode: "value",
        }),
      })[0]?.message,
    ).toContain("Incompatible");
  });
  it("rejects version, unknown property and invalid identity", () => {
    const source = JSON.parse(sample("meter"));
    for (const update of [
      { id: "bad--id" },
      { other: true },
      { schemaVersion: 1 },
    ])
      expect(() =>
        parseDevice(JSON.stringify({ ...source, ...update })),
      ).toThrow();
  });
  it("skips value compatibility checks for identity tables but keeps address checks", () => {
    const source = {
      schemaVersion: 0,
      publisher: "demo",
      id: "identity-test",
      name: "Identity test",
      version: "1.0.0",
      addressSpaces: {
        main: {
          tableTypes: ["demo:identity"],
          registers: [
            { id: "a", address: 1, name: "A", dataType: "int16" },
            { id: "b", address: 2, name: "B", dataType: "uint16", scale: 0.1 },
          ],
        },
      },
    };
    const env = {
      table: () => ({
        definitionMode: "identity" as const,
        layout: { bits: 16 as const, stride: 1 as const },
        allowedTypeOptions: ["bool"],
        hiddenTypeOptions: ["unsigned"],
      }),
      units: () => null,
    };
    expect(deviceIssues(parseDevice(JSON.stringify(source)), env)).toEqual([]);
    const bad = structuredClone(source);
    bad.addressSpaces.main.registers.push(
      { id: "c", address: 2, name: "C", dataType: "hex" },
      { id: "d", address: 70000, name: "D", dataType: "hex" },
    );
    const issues = deviceIssues(parseDevice(JSON.stringify(bad)), env).map(
      (issue) => issue.message,
    );
    expect(issues.some((message) => message.includes("overlap"))).toBe(true);
    expect(issues.some((message) => message.includes("Address outside"))).toBe(
      true,
    );
  });
});
