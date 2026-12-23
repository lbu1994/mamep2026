import {
  decodeEntities,
  lineStarts,
  normalizeLatex,
  tableRows,
  tableRowsWithSpans,
  tablesIn,
} from "./source.mjs";
import {
  deriveShortName,
  parseInlineEnum,
  parseMonitorMeta,
  parseParameterRange,
  splitControlModes,
} from "./metadata.mjs";
import {
  englishDescription,
  localizeBits,
  localizeEnum,
} from "./localize.mjs";

const PARAM_CODE =
  /^([A-Za-z][A-Za-z0-9]*-\d+[A-Za-z0-9]*)\s*\(([0-9A-Fa-f]{4})\)\s*([A-Za-z]*)$/;
const MODE_TOTAL = 9;
const COMMAND_NAMES = {
  "15C0": "MEMOBUS多功能接点输入功能选择",
  "15DF": "MEMOBUS扩展多功能接点输入指令",
  "15E0": "MEMOBUS多功能接点输出功能选择",
};

export function charRange(text, range) {
  const starts = lineStarts(text);
  return [starts[range.start] ?? 0, starts[range.end] ?? text.length];
}

/** Read parameter/monitor rows from HTML tables whose header is No.(Hex.). */
export function parameterEntries(tables) {
  const entries = [];
  for (const table of tables) {
    const rows = tableRows(table.html);
    if (rows.length < 2) continue;
    const header = rows[0];
    if (!header[0]?.includes("No.(Hex.)") || !header.includes("名称")) continue;
    const monitorTable = header.some((cell) => cell.includes("多功能模拟量"));
    for (const row of rows.slice(1)) {
      const match = PARAM_CODE.exec((row[0] ?? "").trim());
      if (!match) continue;
      entries.push({
        code: match[1],
        hex: match[2].toUpperCase(),
        flags: match[3] ?? "",
        name: row[1] ?? "",
        content: row[2] ?? "",
        range: monitorTable ? "" : (row[3] ?? ""),
        monitor: monitorTable || /^U/.test(match[1]),
      });
    }
  }
  return entries;
}

export function extractGroupNames(baseText, section) {
  const [start, end] = charRange(baseText, section);
  const names = new Map();
  for (const table of tablesIn(baseText, start, end)) {
    const rows = tableRows(table.html);
    if (rows[0]?.join("|") !== "参数|名称|参数|名称") continue;
    for (const index of [0, 2]) {
      for (const row of rows.slice(1)) {
        const prefix = row[index]?.trim();
        const name = row[index + 1]?.trim();
        if (prefix && name && !names.has(prefix)) names.set(prefix, name);
      }
    }
  }
  return names;
}

export function reconcileParameters(section11, section12) {
  const detailByCode = new Map();
  for (const entry of section12) detailByCode.set(entry.code, entry);
  const detailByAddr = new Map();
  for (const entry of section12) detailByAddr.set(entry.hex, entry.code);
  const byId = new Map();
  for (const entry of section11) {
    let code = entry.code;
    let hex = entry.hex;
    const detail = detailByCode.get(code);
    if (detail && detail.hex !== hex) {
      const owner = detailByAddr.get(hex);
      if (owner && owner !== code) code = owner;
      else hex = detail.hex;
    }
    const id = code.toLowerCase();
    const existing = byId.get(id);
    if (existing) {
      if (existing.hex !== hex)
        throw new Error(`Conflicting addresses for ${code}: ${existing.hex}/${hex}`);
      continue;
    }
    byId.set(id, {
      ...entry,
      code,
      hex,
      id,
      name: entry.name || detail?.name || code,
    });
  }
  for (const entry of section12) {
    const id = entry.code.toLowerCase();
    const existing = byId.get(id);
    if (existing) {
      if (existing.hex !== entry.hex) existing.hex = entry.hex;
      if (!existing.name) existing.name = entry.name;
      continue;
    }
    byId.set(id, { ...entry, code: entry.code, hex: entry.hex, id });
  }
  return byId;
}

function bitField(bitCell) {
  const match = /^bit\s+([0-9A-Fa-f])\s*(?:[-~–]\s*([0-9A-Fa-f]))?$/i.exec(
    bitCell.trim(),
  );
  if (!match) return null;
  const start = parseInt(match[1], 16);
  const end = match[2] === undefined ? start : parseInt(match[2], 16);
  const width = end - start + 1;
  if (
    !Number.isInteger(start) ||
    start < 0 ||
    start > 15 ||
    width < 1 ||
    start + width > 16
  )
    return null;
  return { start, width };
}

function appendBit(target, bitCell, description) {
  const span = bitField(bitCell);
  const name = (description ?? "").trim();
  if (!span || !name || name === "预约范围") return;
  target.bitsRaw.push({ ...span, name });
}

function parseCommTable(html, kind) {
  const rows = tableRowsWithSpans(html);
  const entries = [];
  let current = null;
  let carried = null;
  for (const row of rows.slice(1)) {
    const cells = row.map((cell) => cell.text);
    const first = (cells[0] ?? "").trim();
    if (/^[0-9A-Fa-f]{4}$/.test(first)) {
      const hex = first.toUpperCase();
      let name = "";
      let description = "";
      let bitHint = null;
      if (cells.length >= 3) {
        if (/^bit\b/i.test(cells[1] ?? "")) bitHint = [cells[1], cells[2]];
        else {
          name = (cells[1] ?? "").trim();
          description = (cells[2] ?? "").trim();
        }
      } else if (cells.length === 2 && carried) {
        name = carried.name;
        description = (cells[1] ?? "").trim();
        carried.left--;
        if (carried.left <= 0) carried = null;
      } else {
        description = (cells[1] ?? "").trim();
        name = /^单位\s*[:：]/.test(description)
          ? ""
          : deriveShortName(description);
      }
      if (cells.length >= 3 && row[1]?.rowspan > 1)
        carried = { name, left: row[1].rowspan - 1 };
      const reserved = name === "预约范围" || description === "预约范围";
      current = reserved ? null : { hex, name, description, bitsRaw: [] };
      if (current) {
        if (!current.name) current.name = COMMAND_NAMES[hex] ?? "";
        entries.push(current);
        if (bitHint) appendBit(current, bitHint[0], bitHint[1]);
      }
      continue;
    }
    if (/^bit\b/i.test(first)) {
      if (current) appendBit(current, first, cells[cells.length - 1]);
      continue;
    }
    if (
      /^[0-9A-Fa-f]{4}\s*[-~–至]\s*[0-9A-Fa-f]/.test(first) ||
      first.includes("、")
    ) {
      current = null;
      carried = null;
    }
  }
  for (const entry of entries) {
    if (!entry.name)
      entry.name = `MEMOBUS ${kind === "command" ? "指令" : "监视"}寄存器 0x${entry.hex}`;
    entry.id = (kind === "command" ? "cmd-" : "mon-") + entry.hex.toLowerCase();
    entry.kind = kind;
  }
  return entries;
}

export function buildBits(raw) {
  const occupied = new Set();
  const bits = [];
  const bitFields = [];
  for (const item of raw) {
    let overlap = false;
    for (let i = item.start; i < item.start + item.width; i++)
      if (occupied.has(i)) overlap = true;
    if (overlap) continue;
    for (let i = item.start; i < item.start + item.width; i++)
      occupied.add(i);
    if (item.width === 1) bits.push({ bit: item.start, name: item.name });
    else
      bitFields.push({
        startBit: item.start,
        width: item.width,
        name: item.name,
      });
  }
  return { bits, bitFields };
}

export function parseCommTables(baseText) {
  const starts = lineStarts(baseText);
  const lines = baseText.split(/\r?\n/);
  const startLine = lines.findIndex((line) => /^## 6\.3 MEMOBUS通信/.test(line));
  const endLine = lines.findIndex((line) => /^# 7 故障诊断/.test(line));
  if (startLine < 0 || endLine < 0) throw new Error("Missing section 6.3");
  const tables = tablesIn(baseText, starts[startLine], starts[endLine]);
  const result = [];
  for (const table of tables) {
    if (!table.html.includes("寄存器编号(Hex.)")) continue;
    if (table.html.includes("运行指令、多功能输入指令"))
      result.push(...parseCommTable(table.html, "command"));
    else if (
      table.html.includes("变频器状态1") ||
      (table.html.includes("00DD") && table.html.includes("oFA1x内容(CN5-B)"))
    )
      result.push(...parseCommTable(table.html, "monitor"));
  }
  if (!result.some((entry) => entry.kind === "command"))
    throw new Error("Missing command data table");
  if (!result.some((entry) => entry.kind === "monitor"))
    throw new Error("Missing monitor data table");
  return result;
}

export function extractDetails(lines, startLine) {
  const codeHeading =
    /^#{0,6}\s*■\s*([A-Za-z][A-Za-z0-9]*-\d+[A-Za-z0-9]*)\s*[:：]\s*(.*)$/;
  const boundary = /^#{0,6}\s*[■◆]/;
  const chapterHeading = /^#{1,6}\s+\d+\.\d+/;
  const topHeading = /^#\s+/;
  const details = new Map();
  let current = null;
  for (let line = startLine; line < lines.length; line++) {
    const trimmed = lines[line].trim();
    const code = codeHeading.exec(trimmed);
    if (code) {
      current = code[1].toLowerCase();
      const list = details.get(current) ?? [];
      details.set(current, list);
      continue;
    }
    if (
      boundary.test(trimmed) ||
      chapterHeading.test(trimmed) ||
      topHeading.test(trimmed)
    ) {
      current = null;
      continue;
    }
    if (current) {
      const list = details.get(current);
      if (list) list.push(lines[line]);
    }
  }
  const result = new Map();
  for (const [id, linesList] of details) {
    const text = linesList.join("\n").trim();
    if (text)
      result.set(id, result.has(id) ? result.get(id) + "\n\n" + text : text);
  }
  return result;
}

export function supplementNotes(supplement, entryIds) {
  const notes = new Map();
  const add = (id, text) => {
    if (!entryIds.has(id)) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    const list = notes.get(id) ?? [];
    if (!list.includes(trimmed) && list.length < 40) list.push(trimmed);
    notes.set(id, list);
  };
  const tables = tablesIn(supplement.text);
  for (const entry of parameterEntries(tables)) {
    const id = entry.code.toLowerCase();
    const desc = splitControlModes(entry.content).description;
    const range = entry.range ? `（出厂设定/范围：${entry.range}）` : "";
    add(id, `${entry.name}：${desc}${range}`.slice(0, 1500));
  }
  for (const rawLine of supplement.text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /<table|<\/table|<tr|<td/.test(line)) continue;
    if (/^!\[/.test(line)) continue;
    const plain = decodeEntities(
      line
        .replace(/^#{1,6}\s*/, "")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/\*\*/g, "")
        .replace(/\s+/g, " "),
    ).trim();
    if (!plain || plain.length > 1500) continue;
    const codes = plain.match(/[A-Za-z][A-Za-z0-9]*-\d+[A-Za-z0-9]*/g) ?? [];
    for (const code of new Set(codes)) add(code.toLowerCase(), plain);
  }
  return notes;
}

export function buildRegister(entry, id, code, hex, translations) {
  const en = translations.registers[id];
  if (!en?.name) throw new Error(`Missing en-US name ${id}`);
  const baseName = normalizeLatex(entry.name || code || id);
  const zhName =
    !entry.commKind && entry.code ? `${entry.code}: ${baseName}` : baseName;
  const enName = !entry.commKind && entry.code ? `${entry.code}: ${en.name}` : en.name;
  const register = {
    id,
    address: "0x" + hex.toUpperCase().padStart(4, "0"),
    name: { "zh-CN": zhName, "en-US": normalizeLatex(enName) },
  };
  if (entry.aliases?.length) register.aliases = entry.aliases;
  const content = entry.content ?? entry.description ?? "";
  const split = splitControlModes(content);
  let description = split.description;
  if (entry.commKind)
    description =
      entry.description === entry.name ? "" : (entry.description ?? "");
  let metadata = {};
  let fallbackNote = "";
  if (!entry.commKind && entry.monitor) {
    metadata = parseMonitorMeta(content);
  } else if (!entry.commKind && entry.range !== undefined) {
    const parsed = parseParameterRange(entry.range);
    if (parsed.fallback !== undefined) {
      if (parsed.fallback && parsed.fallback !== "-")
        fallbackNote = `（出厂设定/范围：${parsed.fallback}）`;
    } else metadata = parsed;
  }
  if (metadata.dataType) register.dataType = metadata.dataType;
  if (metadata.scale !== undefined) register.scale = metadata.scale;
  if (metadata.unit) register.unit = metadata.unit;
  if (metadata.min !== undefined) register.min = metadata.min;
  if (metadata.max !== undefined) register.max = metadata.max;
  if (metadata.default !== undefined) register.default = metadata.default;
  if (!entry.commKind && !entry.monitor && description) {
    const parsedEnum = parseInlineEnum(description);
    if (parsedEnum) {
      const keys = Object.keys(parsedEnum.entries);
      const bounds =
        register.dataType === "int16" ? [-32768, 32767] : [0, 65535];
      const valid = keys.every((key) => {
        if (!/^(?:0|-?[1-9][0-9]*)$/.test(key)) return false;
        const value = Number(key);
        return value >= bounds[0] && value <= bounds[1];
      });
      if (valid) {
        register.enum = localizeEnum(id, parsedEnum.entries, en);
        description = (
          description.slice(0, parsedEnum.start) +
          description.slice(parsedEnum.end)
        )
          .replace(/\s+/g, " ")
          .replace(/\s+([。；，,])/g, "$1")
          .trim();
        if (!register.dataType && keys.every((key) => Number(key) >= 0))
          register.dataType = "uint16";
      }
    }
  }
  const pieces = [description, fallbackNote].filter(Boolean);
  if (split.modes.length && split.modes.length < MODE_TOTAL)
    pieces.push(`（适用控制模式：${split.modes.join("、")}）`);
  const zhDescription = pieces.length ? normalizeLatex(pieces.join(" ")) : "";
  const enDescription = normalizeLatex(
    englishDescription(entry, en, zhDescription),
  );
  if (zhDescription && enDescription)
    register.description = { "zh-CN": zhDescription, "en-US": enDescription };
  else if (zhDescription) register.description = zhDescription;
  else if (enDescription) register.description = { "en-US": enDescription };
  if (entry.bits) {
    if (entry.bits.bits.length)
      register.bits = localizeBits(id, entry.bits.bits, en);
    if (entry.bits.bitFields.length)
      register.bitFields = localizeBits(id, entry.bits.bitFields, en);
  }
  return register;
}

export function categoryIdOf(entry) {
  if (entry.commKind === "command") return "command-data";
  if (entry.commKind === "monitor") return "monitor-data";
  return (entry.code ?? "").split("-")[0].toLowerCase();
}

export function buildCategories(entries, groupNames, translations) {
  const parameterPrefixes = [];
  const monitorPrefixes = [];
  const firstAddress = new Map();
  for (const entry of entries) {
    const id = categoryIdOf(entry);
    if (entry.commKind) continue;
    const list = entry.monitor ? monitorPrefixes : parameterPrefixes;
    if (!list.includes(id)) list.push(id);
    const address = parseInt(entry.hex, 16);
    const previous = firstAddress.get(id);
    if (previous === undefined || address < previous)
      firstAddress.set(id, address);
  }
  const order = [...groupNames.keys()].map((prefix) => prefix.toLowerCase());
  const sortPrefixes = (list) =>
    list.sort((a, b) => {
      const left = order.indexOf(a);
      const right = order.indexOf(b);
      if (left >= 0 && right >= 0) return left - right;
      if (left >= 0) return -1;
      if (right >= 0) return 1;
      return (
        (firstAddress.get(a) ?? 1e9) - (firstAddress.get(b) ?? 1e9) ||
        a.localeCompare(b)
      );
    });
  const displayName = (prefixId) => {
    for (const [prefix, name] of groupNames)
      if (prefix.toLowerCase() === prefixId) return name;
    if (prefixId === "ud") return "控制监视";
    if (prefixId === "na") return "PM控制补充调整（nA）";
    return prefixId.toUpperCase() + " 参数";
  };
  const categoryName = (id, zh) => {
    const en = translations.categories[id];
    if (!en) throw new Error(`Missing en-US category ${id}`);
    return { "zh-CN": zh, "en-US": en };
  };
  const leaf = (prefixId) => ({
    id: prefixId,
    name: categoryName(prefixId, displayName(prefixId)),
  });
  const categories = [];
  if (parameterPrefixes.length)
    categories.push({
      id: "parameters",
      name: categoryName("parameters", "参数"),
      children: sortPrefixes(parameterPrefixes).map(leaf),
    });
  if (monitorPrefixes.length)
    categories.push({
      id: "monitors",
      name: categoryName("monitors", "监视"),
      children: sortPrefixes(monitorPrefixes).map(leaf),
    });
  const comm = [];
  if (entries.some((entry) => entry.commKind === "command"))
    comm.push({
      id: "command-data",
      name: categoryName("command-data", "指令数据"),
    });
  if (entries.some((entry) => entry.commKind === "monitor"))
    comm.push({
      id: "monitor-data",
      name: categoryName("monitor-data", "监视数据"),
    });
  if (comm.length)
    categories.push({
      id: "communication",
      name: categoryName("communication", "通信数据"),
      children: comm,
    });
  return categories;
}
