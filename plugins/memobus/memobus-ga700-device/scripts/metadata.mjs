const CONTROL_MODES = [
  "V/f",
  "CL-V/f",
  "OLV",
  "CLV",
  "AOLV",
  "OLV/PM",
  "AOLV/PM",
  "CLV/PM",
  "EZOLV",
];
const SORTED_MODES = [...CONTROL_MODES].sort((a, b) => b.length - a.length);

const UNIT =
  /^(?:%|s|ms|Hz|kHz|A|V|W|kW|min|h|rad|°|°C|Ω|mH|μF|kgm2|ppr|r\/min|min-1|rpm|次|度)$/;

/** Strip the leading control-mode list shared by almost every manual row. */
export function splitControlModes(content) {
  const text = content.trim();
  const lower = text.toLowerCase();
  let pos = 0;
  const modes = [];
  while (pos < text.length) {
    const start = modes.length ? pos + 1 : 0;
    if (modes.length && text[pos] !== " ") break;
    const found = SORTED_MODES.find((mode) =>
      lower.startsWith(mode.toLowerCase(), start),
    );
    if (!found) break;
    modes.push(found);
    pos = start + found.length;
  }
  if (!modes.length) return { modes: [], description: text };
  const description = text.slice(pos).trim();
  return { modes, description };
}

function topGroups(text) {
  const groups = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") {
      if (depth === 0) start = i;
      depth++;
    } else if (text[i] === ")") {
      depth--;
      if (depth === 0) groups.push({ start, end: i, inner: text.slice(start + 1, i) });
    }
  }
  return groups;
}

function parseNumber(text) {
  if (!/^[-+]?\d+(?:\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function decimalsOf(text) {
  const match = /\.(\d+)/.exec(text);
  return match ? match[1].length : 0;
}

function hexLike(token) {
  return /^[0-9A-Fa-f]+$/.test(token) && /[A-Fa-f]/.test(token);
}

function parseListRange(inner) {
  const parts = inner.split(/[，,、]/).map((part) => part.trim());
  if (parts.length < 2 || parts.some((part) => parseNumber(part) === null)) return null;
  const values = parts.map(Number);
  return { min: Math.min(...values), max: Math.max(...values) };
}

function parseRangeText(inner) {
  const trimmed = inner.trim();
  const list = parseListRange(trimmed);
  if (list) {
    return { min: list.min, max: list.max, minText: String(list.min), maxText: String(list.max), unit: "", numeric: true };
  }
  const match =
    /^([-+]?\d+(?:\.\d+)?)\s*(?:-|~|～|至)\s*([-+]?\d+(?:\.\d+)?)(.*)$/.exec(trimmed);
  if (!match) return { raw: trimmed };
  const min = parseNumber(match[1]);
  const max = parseNumber(match[2]);
  if (min === null || max === null) return { raw: trimmed };
  const rest = match[3];
  if (rest && !/^\s/.test(rest)) {
    const attached = rest.trim();
    if (hexLike(attached) || hexLike(match[1]) || hexLike(match[2]))
      return { raw: trimmed };
  }
  const unit = rest.trim();
  if (unit && !UNIT.test(unit)) return { raw: trimmed };
  if (decimalsOf(match[1]) > 4 || decimalsOf(match[2]) > 4) return { raw: trimmed };
  return { min, max, minText: match[1], maxText: match[2], unit, numeric: true };
}

function parseDefaultPart(prefix) {
  const trimmed = prefix.trim();
  if (!trimmed) return { text: "", value: null, unit: "" };
  const match = /^([-+]?\d+(?:\.\d+)?)\s*([A-Za-z%°Ωμ/.-]*)$/.exec(trimmed);
  if (!match) return { text: trimmed, value: null, unit: "" };
  if (match[2] && !UNIT.test(match[2])) return { text: trimmed, value: null, unit: "" };
  if (hexLike(match[1])) return { text: trimmed, value: null, unit: "" };
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return { text: trimmed, value: null, unit: "" };
  return { text: trimmed, value, unit: match[2], numberText: match[1] };
}

/** Parse the manual's "出厂设定(设定范围)" column into device metadata. */
export function parseParameterRange(raw) {
  const groups = topGroups(raw);
  const last = groups[groups.length - 1];
  if (!last || raw.slice(last.end + 1).trim() !== "") return { fallback: raw.trim() };
  const range = parseRangeText(last.inner);
  if (!range.numeric) return { fallback: raw.trim() };
  const prefix = raw.slice(0, last.start);
  const def = parseDefaultPart(prefix);
  const unit = range.unit || def.unit;
  if (range.unit && def.unit && range.unit !== def.unit)
    return { fallback: raw.trim() };
  const decimals = Math.max(
    range.minText ? decimalsOf(range.minText) : 0,
    range.maxText ? decimalsOf(range.maxText) : 0,
    def.numberText ? decimalsOf(def.numberText) : 0,
  );
  if (decimals > 4) return { fallback: raw.trim() };
  const scale = decimals === 0 ? 1 : 10 ** -decimals;
  const signed = range.min < 0 || (def.value !== null && def.value < 0);
  const minInt = Math.round(range.min / scale);
  const maxInt = Math.round(range.max / scale);
  const limit = signed ? 32768 : 65536;
  const minLimit = signed ? -32768 : 0;
  if (maxInt >= limit || minInt < minLimit || minInt > maxInt)
    return { fallback: raw.trim() };
  let defaultValue;
  if (def.value !== null) defaultValue = def.value;
  else if (def.text && def.text !== "-") defaultValue = def.text;
  if (
    typeof defaultValue === "number" &&
    (defaultValue < range.min || defaultValue > range.max ||
      Math.abs(Math.round(defaultValue / scale) * scale - defaultValue) > scale / 2)
  )
    defaultValue = def.text || undefined;
  const result = {
    dataType: signed ? "int16" : "uint16",
    min: range.min,
    max: range.max,
  };
  if (scale !== 1) result.scale = scale;
  if (unit) result.unit = unit;
  if (defaultValue !== undefined) result.default = defaultValue;
  return result;
}

/** Infer unit/scale for U monitors from their "单位: 0.01 Hz" notes. */
export function parseMonitorMeta(content) {
  if ((content.match(/单位\s*[:：]/g) ?? []).length !== 1) return {};
  if (/[=＝]|额定|取决于/.test(content)) return {};
  const match =
    /单位\s*[:：]\s*(\d+(?:\.\d+)?)?\s*([A-Za-z%°Ωμ][A-Za-z0-9%°Ωμ/.-]*)/.exec(
      content,
    );
  if (!match) return {};
  const unit = match[2].trim();
  if (!UNIT.test(unit)) return {};
  const number = match[1];
  let scale = 1;
  if (number) {
    const value = Number(number);
    const allowed = [1, 0.1, 0.01, 0.001, 0.0001];
    if (!allowed.includes(value)) return {};
    scale = value;
  }
  return {
    dataType: "uint16",
    ...(scale !== 1 ? { scale } : {}),
    unit,
  };
}

/**
 * Extract a contiguous enum list from inline `0:xxx1:yyy` prose.
 * Returns the enum map and the span to remove from the description.
 */
export function parseInlineEnum(text) {
  const re = /(-?\d+)\s*[:：]/g;
  const tokens = [];
  let match;
  while ((match = re.exec(text))) {
    const prev = match.index > 0 ? text[match.index - 1] : "";
    if (/[0-9A-Za-z.%]/.test(prev)) continue;
    tokens.push({
      key: Number(match[1]),
      start: match.index,
      valueStart: match.index + match[0].length,
    });
  }
  let best = null;
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i];
    if (first.key !== 0 && first.key !== 1) continue;
    const indices = [i];
    let expected = first.key + 1;
    for (let j = i + 1; j < tokens.length; j++) {
      if (tokens[j].key !== expected) continue;
      indices.push(j);
      expected++;
    }
    if (indices.length < 2) continue;
    const entries = {};
    let valid = true;
    let spanEnd = 0;
    for (let k = 0; k < indices.length; k++) {
      const token = tokens[indices[k]];
      const next = k + 1 < indices.length ? tokens[indices[k + 1]] : null;
      const raw = text.slice(
        token.valueStart,
        next ? next.start : text.length,
      );
      let value = raw.trim();
      if (!next) {
        const cut = raw.search(/[(（]注[)）]/);
        const segment = cut > 0 ? raw.slice(0, cut) : raw;
        spanEnd = token.valueStart + segment.trimEnd().length;
        if (cut > 0) value = raw.slice(0, cut).trim();
      }
      value = value.replace(/[。.;；]$/, "").trim();
      if (!value || value.length > 200 || /[:：]/.test(value)) {
        valid = false;
        break;
      }
      entries[String(token.key)] = value;
    }
    if (!valid) continue;
    if (!best || indices.length > best.count)
      best = { entries, count: indices.length, start: first.start, end: spanEnd };
  }
  if (!best) return null;
  return best;
}

/** Derive a short display name for two-column command/monitor register rows. */
export function deriveShortName(text) {
  const cut = text.search(/设定范围\s*[:：]|\(注\)|[（(]注[)）]|[（(]单位|单位\s*[:：]/);
  let head = (cut > 0 ? text.slice(0, cut) : text).trim().replace(/[，,。.;；]$/, "");
  if (head.length > 46) head = head.slice(0, 46).trim();
  return head || text.slice(0, 46).trim();
}
