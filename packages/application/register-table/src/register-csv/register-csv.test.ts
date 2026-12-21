import { utf8ByteLength } from "./format";
import { describe, it, expect } from "vitest";
import { createRegisterSheet, createEmptyRow, ok } from "@mamep2026/domain";
import { createDataTypeResolver } from "@mamep2026/data-conversion";
import {
  parseRegisterCsv,
  prepareRegisterCsvImport,
  serializeRegisterCsv,
  registerCsvFileName,
  CSV_BYTE_LIMIT,
} from "./index";

const sheet = createRegisterSheet("Motor", 0);
const prefix = "#Format,Mamep Register Table\n#Version,1\n";
const header = "GroupID,RowType,Name,Address(DEC),Bit,Data,Type,Comment\n";
const preview = (text: string) =>
  prepareRegisterCsvImport(parseRegisterCsv(text), sheet);
describe("Register CSV structure", () => {
  it("preserves line breaks, escaped quotes, empty cells and blank rows", () => {
    const result = preview(
      '\uFEFF name ,comment,extra\r\n"Line, 1","a""b\r\n电流",X\r\n\r\n,,\n',
    );
    expect(result.rows.map((row) => [row.name, row.comment])).toEqual([
      ["Line, 1", 'a"b\r\n电流'],
      ["", ""],
      ["", ""],
    ]);
    expect(result.issues).toEqual([
      { code: "ignored", field: "extra", record: 1 },
    ]);
    expect(result.matched).toBe(2);
  });
  it.each([
    ['Name\n"Bad', "format"],
    ['Name\n"a"b', "format"],
    ['Name\nx"y', "format"],
    ["Name\nx,y", "format"],
    ["Name, name \nx,y", "duplicate"],
    ["Foo,Bar\n1,2", "columns"],
    ["Name\n", "empty"],
    [prefix.replace("Version,1", "Version,2") + header, "version"],
    [prefix + "Name\nX", "format"],
    ["Name\nX\0", "format"],
  ])("rejects malformed or unusable input %s", (text, code) =>
    expect(() => preview(text)).toThrow(code),
  );
  it("rejects oversized UTF-8 before parsing and excess expansion before commit", () => {
    expect(() => preview("名".repeat(Math.ceil(CSV_BYTE_LIMIT / 3)))).toThrow(
      "size",
    );
    expect(() => preview("Address\n0-65535\n0-65535")).toThrow("limit");
    expect(() => preview("Address,Type\n" + "0,binary\n".repeat(5900))).toThrow(
      "limit",
    );
  });
  it("counts UTF-8 bytes for BMP characters, pairs and lone surrogates", () => {
    expect(utf8ByteLength("Aé电🚀\uD800")).toBe(1 + 2 + 3 + 4 + 3);
  });
  it("uses a safe name with the CSV extension", () => {
    expect(registerCsvFileName("Motor:1/A")).toBe("Motor_1_A.csv");
    expect(registerCsvFileName("CON")).toBe("_CON.csv");
  });
});

describe("Register CSV conversion", () => {
  it("prefers decimal for the entire column and never borrows a lower priority cell", () => {
    const { rows } = preview(
      "Address(HEX),Address, ADDRESS(dec) ,Type\n0010,21,10,unsigned\n4,8,,hex\n5,9,70000,hex",
    );
    expect(rows.map((row) => row.addressValue?.value)).toEqual([
      10,
      undefined,
      undefined,
    ]);
  });
  it("honors explicit hex and uses the destination radix for bare addresses", () => {
    const { rows } = preview("Address,Address(HEX)\n10,00FF-0100");
    expect(rows[0]).toMatchObject({
      addressDraft: "255-256",
      registerCount: 2,
    });
    const result = prepareRegisterCsvImport(parseRegisterCsv("Address\n10"), {
      ...sheet,
      registerRadix: "hex",
    });
    expect(result.rows[0]).toMatchObject({
      addressDraft: "0010",
      addressValue: { value: 16 },
    });
  });
  it("clears only invalid fields and parses data after type fallback", () => {
    const { rows, issues } = preview(
      "Name,Address,Data,Type,Comment\nA,99999,12.3,unsigned-0.1,ok\nB,101,abc,unsigned,\nC,102,1234,unknown,\nD,103,,float32,",
    );
    expect(rows[0]).toMatchObject({
      name: "A",
      addressValue: null,
      comment: "ok",
      registerValues: [{ value: 123 }],
    });
    expect(rows[1]).toMatchObject({
      addressDraft: "101",
      cellText: "",
      registerValues: null,
    });
    expect(rows[2]).toMatchObject({
      dataType: "hex",
      registerValues: [{ value: 4660 }],
    });
    expect(rows[3]).toMatchObject({
      dataType: "hex",
      cellText: "",
      registerValues: null,
    });
    expect(issues.map((issue) => issue.code)).toEqual([
      "address",
      "data",
      "default",
      "default",
    ]);
  });
  it.each([
    ["1-2", "float32", "1.5", [16320, 0]],
    ["1-2", "unix-timestamp", "1970-01-01 00:00:01", [0, 1]],
    ["1", "signed-0.1", "-5.2", [65484]],
  ] as const)("reads %s as %s", (address, type, text, values) => {
    const row = preview(
      ["Address,Data,Type", [address, text, type].join(",")].join("\n"),
    ).rows[0];
    expect(row?.registerValues?.map((value) => value.value)).toEqual(values);
  });
  it("honors stride and hidden columns on a plugin sheet", () => {
    const plugin = createRegisterSheet("Custom", 0, "vendor:table");
    plugin.addressLayout = { bits: 32, stride: 2 };
    const result = prepareRegisterCsvImport(
      parseRegisterCsv("Name,Address,Type\nSkip,20-24,hex"),
      plugin,
      undefined,
      ["name"],
    );
    expect(result.rows[0]).toMatchObject({ name: "", registerCount: 3 });
    expect(
      serializeRegisterCsv({ ...plugin, rows: result.rows }, "full", ["name"]),
    ).toContain("1,Word,22,,");
  });
  it("uses the registered scalar codec and exports no synthetic words", () => {
    const resolver = createDataTypeResolver();
    const type = "vendor:pair";
    expect(
      resolver.register(type, {
        unitCount: 2,
        parse: () => ok({ units: [5, 9] }),
        format: (values) => values.join("/"),
      }).ok,
    ).toBe(true);
    const plugin = createRegisterSheet("Custom", 0, "vendor:custom");
    plugin.addressLayout = {
      bits: 32,
      stride: 2,
      scalarTypes: [{ type, label: "Pair" }],
    };
    plugin.registerRadix = "hex";
    const file = parseRegisterCsv("Address(DEC),Data,Type\n16,5/9,vendor:pair");
    const result = prepareRegisterCsvImport(file, plugin, resolver);
    expect(result.rows[0]).toMatchObject({
      addressDraft: "00000010",
      dataType: type,
      cellText: "5/9",
      registerCount: 2,
    });
    expect(
      serializeRegisterCsv({ ...plugin, rows: result.rows }, "full"),
    ).not.toContain(",Word,");
  });
});

describe("Complete register CSV", () => {
  it("resolves unordered children, discards orphan and duplicate records and derives values from the parent", () => {
    const input =
      prefix +
      header +
      [
        "1,Bit,Ready,100,0,0,bool,Bit comment",
        "1,Word,High,100,,0000,binary,Word comment",
        "1,Register,Main,100-101,,0001 0002,hex,",
        "1,Word,Duplicate,100,,,hex,",
        "1,Bit,Invalid,100,16,,bool,",
        "1,Word,Outside,102,,,hex,",
        "2,Word,Orphan,100,,,hex,",
        "1,Unknown,Skip,100,,,,",
      ].join("\n");
    const { rows, issues } = preview(input);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.registers).toEqual([
      { name: "High", dataType: "binary", comment: "Word comment" },
      { name: "", dataType: "hex", comment: "" },
    ]);
    expect(rows[0]?.bitNames?.[0]?.[0]).toBe("Ready");
    expect(rows[0]?.bitComments?.[0]?.[0]).toBe("Bit comment");
    expect(rows[0]?.registerValues?.map((raw) => raw.value)).toEqual([1, 2]);
    expect(issues.filter((item) => item.code === "conflict")).toHaveLength(2);
    expect(issues.filter((item) => item.code === "child")).toHaveLength(5);
    const text = serializeRegisterCsv({ ...sheet, rows }, "full");
    expect(text).toContain("1,Bit,Ready,100,0,1,bool,Bit comment");
    expect(text.match(/^1,Bit,/gm)).toHaveLength(16);
  });
  it("retains duplicate or absent group parents without ambiguous child metadata", () => {
    const { rows } = preview(
      prefix +
        header +
        "1,Register,A,1-2\n1,Word,X,1\n1,Register,B,1-2\n,Register,C,1",
    );
    expect(rows.map((row) => row.name)).toEqual(["A", "B", "C"]);
    expect(rows[0]?.registers?.[0]?.name).toBe("");
  });
  it("preserves settings, never includes transforms and emits an exact BOM/CRLF header", () => {
    const source = {
      ...sheet,
      rows: [createEmptyRow()],
      slaveAddress: 23,
      writeVerify: { mode: "delayed" as const, delayMs: 200 },
      addressTransform: { transformId: "private", enabled: true },
    };
    const simple = serializeRegisterCsv(source, "simple");
    expect(simple).toBe(
      "\uFEFFName,Address(DEC),Data,Type,Comment\r\n,,,hex,\r\n",
    );
    const full = serializeRegisterCsv(source, "full");
    expect(full).not.toContain("private");
    expect(preview(full).settings).toEqual({
      name: "Motor",
      slaveAddress: 23,
      registerRadix: "dec",
      writeVerify: source.writeVerify,
    });
  });
});
