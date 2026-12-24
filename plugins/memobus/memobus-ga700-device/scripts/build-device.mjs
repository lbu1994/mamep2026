import { readFileSync } from "node:fs";
import {
  discoverSource,
  manualToMarkdown,
  normalizeLatex,
  sectionRange,
  tablesIn,
} from "./source.mjs";
import {
  buildBits,
  buildCategories,
  buildRegister,
  categoryIdOf,
  charRange,
  extractDetails,
  extractGroupNames,
  parameterEntries,
  parseCommTables,
  reconcileParameters,
  supplementNotes,
} from "./device-entries.mjs";

function collectEntries(base, supplements) {
  const lines = base.text.split(/\r?\n/);
  const range11 = sectionRange(lines, /^# 11 参数一览表/, /^# 12 参数的详细内容/);
  const range12 = sectionRange(lines, /^# 12 参数的详细内容/, /^# (?!12)/);
  if (!range11 || !range12) throw new Error("Missing parameter sections");
  const [start11, end11] = charRange(base.text, range11);
  const [start12, end12] = charRange(base.text, range12);
  const s11 = parameterEntries(tablesIn(base.text, start11, end11));
  const s12 = parameterEntries(tablesIn(base.text, start12, end12));
  const groupNames = extractGroupNames(base.text, range11);
  const reconciled = reconcileParameters(s11, s12);
  const mainCount = reconciled.size;
  const entryIds = new Set(reconciled.keys());
  let supplementAdded = 0;
  for (const supplement of supplements) {
    const seen = new Set();
    for (const entry of parameterEntries(tablesIn(supplement.text))) {
      const id = entry.code.toLowerCase();
      if (seen.has(id)) continue;
      seen.add(id);
      if (entryIds.has(id)) continue;
      const owner = [...reconciled.values()].find(
        (item) => item.hex === entry.hex,
      );
      if (owner)
        throw new Error(
          `Supplement ${entry.code} collides with ${owner.code} at ${entry.hex}`,
        );
      reconciled.set(id, { ...entry, id, code: entry.code, hex: entry.hex });
      entryIds.add(id);
      supplementAdded++;
    }
  }
  const addresses = new Map();
  for (const entry of reconciled.values()) {
    if (addresses.has(entry.hex))
      throw new Error(
        `Duplicate address ${entry.hex}: ${entry.code} / ${addresses.get(entry.hex)}`,
      );
    addresses.set(entry.hex, entry.code);
  }
  const commKept = [];
  for (const entry of parseCommTables(base.text)) {
    entry.bits = buildBits(entry.bitsRaw);
    if (addresses.has(entry.hex)) continue;
    addresses.set(entry.hex, entry.id);
    commKept.push(entry);
  }
  const allEntries = [...reconciled.values(), ...commKept];
  for (const entry of allEntries) {
    if (entry.kind === "command") entry.commKind = "command";
    else if (entry.kind === "monitor") entry.commKind = "monitor";
    if (entry.kind) entry.monitor = false;
  }
  return {
    lines,
    range12,
    groupNames,
    entryIds,
    reconciled,
    allEntries,
    mainCount,
    supplementAdded,
    commCount: commKept.length,
  };
}

function loadTranslations() {
  return JSON.parse(
    readFileSync(new URL("./i18n/en-US.json", import.meta.url), "utf8"),
  );
}

const PARAMETER_CODE = /^([A-Z])([0-9A-F])-([0-9]{2})$/;

function parameterNewNumber(code) {
  const match = PARAMETER_CODE.exec(code?.trim().toUpperCase() ?? "");
  if (!match) return undefined;
  const letter = match[1].charCodeAt(0) - 64;
  const second = match[2];
  const suffix = Number(match[3]);
  return second >= "0" && second <= "9"
    ? 1000 * letter + 100 * Number(second) + suffix
    : 30000 + 1000 * letter + 100 * (second.charCodeAt(0) - 65) + suffix;
}

function buildRegisters(allEntries, translations) {
  const registers = [];
  for (const entry of allEntries) {
    const id =
      entry.id ?? (entry.code ? entry.code.toLowerCase() : entry.hex.toLowerCase());
    entry.id = id;
    const code = entry.code ?? entry.hex.toUpperCase() + "H";
    const register = buildRegister(entry, id, code, entry.hex, translations);
    register.categories = [categoryIdOf(entry)];
    register.aliases = entry.commKind
      ? ["0x" + entry.hex.toUpperCase(), entry.hex.toUpperCase() + "H"]
      : [code];
    registers.push({
      entry,
      register,
      address: parseInt(entry.hex, 16),
      newNumber: entry.commKind ? undefined : parameterNewNumber(entry.code),
    });
  }
  return registers.sort((a, b) => a.address - b.address);
}

function chineseTitle(entry) {
  const base = normalizeLatex(entry.name || entry.code || entry.id);
  return !entry.commKind && entry.code ? `${entry.code}: ${base}` : base;
}

function buildDocumentation(registers, details, notes, supplements) {
  const documentation = [];
  let registerDocs = 0;
  for (const item of registers) {
    const raw = details.get(item.entry.id);
    const itemNotes = notes.get(item.entry.id);
    if (!raw && !itemNotes) continue;
    let body = raw ? manualToMarkdown(raw) : "";
    if (itemNotes) {
      for (const [label, list] of itemNotes) {
        const block =
          "## 补充说明 " + label + "\n" + list.map((line) => "- " + line).join("\n");
        body = body ? body + "\n\n" + block : block;
      }
    }
    body = body.trim();
    if (!body) continue;
    const docId = "doc-" + item.entry.id;
    documentation.push({
      id: docId,
      title: chineseTitle(item.entry),
      markdown: body,
    });
    item.register.documentationId = docId;
    registerDocs++;
  }
  for (const supplement of supplements) {
    const body = manualToMarkdown(supplement.text).trim();
    if (!body) continue;
    documentation.push({
      id: "doc-prg-" + supplement.prg,
      title: `补充说明资料 ${supplement.label}`,
      markdown: body,
    });
  }
  return { documentation, registerDocs };
}

function collectNotes(supplements, entryIds) {
  const notes = new Map();
  for (const supplement of supplements) {
    for (const [id, list] of supplementNotes(supplement, entryIds)) {
      const map = notes.get(id) ?? new Map();
      map.set(supplement.label, list);
      notes.set(id, map);
    }
  }
  return notes;
}

export function buildGa700Device(sourceDir) {
  const translations = loadTranslations();
  const { base, supplements } = discoverSource(sourceDir);
  const entries = collectEntries(base, supplements);
  const registers = buildRegisters(entries.allEntries, translations);
  const details = extractDetails(entries.lines, entries.range12.start + 1);
  const notes = collectNotes(supplements, entries.entryIds);
  const { documentation, registerDocs } = buildDocumentation(
    registers,
    details,
    notes,
    supplements,
  );
  const device = {
    schemaVersion: 0,
    publisher: "yaskawa",
    id: "ga700",
    name: { "zh-CN": "安川 GA700 变频器", "en-US": "Yaskawa GA700 Inverter" },
    version: "1.44.1",
    vendor: translations.device.vendor,
    model: translations.device.model,
    defaultLanguage: "zh-CN",
    description: {
      "zh-CN":
        "安川 GA700 高性能型变频器 MEMOBUS/Modbus 保持寄存器字典。数据来源：SICP C710617 06F 技术手册及 PRG 01038～01044 补充说明资料。",
      "en-US": translations.device.description,
    },
    byteOrder: "big",
    wordOrder: "high-first",
    categories: buildCategories(
      entries.allEntries,
      entries.groupNames,
      translations,
    ),
    documentation,
    addressSpaces: {
      memobus: {
        tableTypes: [
          "holding-register",
          "memobus-reg-non-contiguous-rw:holding-register",
        ],
        registers: registers.map((item) => item.register),
      },
      "memobus-parameter": {
        tableTypes: [
          "memobus-new-reg-contiguous-rw:new-register",
          "memobus-new-reg-non-contiguous-rw:parameter-register",
          "memobus-new-reg-default-r:default-register",
          "memobus-new-reg-llim-r:llim-register",
          "memobus-new-reg-ulim-r:ulim-register",
          "memobus-new-reg-dec-point-pos-r:decpt-register",
        ],
        registers: registers
          .filter((item) => item.newNumber !== undefined)
          .map((item) => ({
            ...structuredClone(item.register),
            id: "prm-" + item.register.id,
            address:
              "0x" + item.newNumber.toString(16).toUpperCase().padStart(4, "0"),
          })),
      },
    },
  };
  return {
    device,
    stats: {
      mainRegisters: entries.mainCount,
      supplementAdded: entries.supplementAdded,
      commRegisters: entries.commCount,
      totalRegisters: registers.length,
      registerDocs,
      totalDocs: documentation.length,
      bytes: Buffer.byteLength(JSON.stringify(device, null, 2) + "\n", "utf8"),
    },
  };
}
