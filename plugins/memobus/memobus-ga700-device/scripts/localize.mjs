export function localizeEnum(id, entries, en) {
  const result = {};
  for (const [key, value] of Object.entries(entries)) {
    const english = en.enum?.[key];
    if (!english) throw new Error(`Missing en-US enum ${id} ${key}`);
    result[key] = { "zh-CN": value, "en-US": english };
  }
  return result;
}

export function localizeBits(id, items, en) {
  return items.map((bit) => {
    const key = String(bit.bit ?? bit.startBit);
    const english = en.bits?.[key];
    if (!english) throw new Error(`Missing en-US bit ${id} ${key}`);
    return { ...bit, name: { "zh-CN": bit.name, "en-US": english } };
  });
}

export function englishDescription(entry, en, zhDescription) {
  const raw = en.description ?? "";
  if (!raw || !entry.commKind) return raw;
  if (!zhDescription) return "";
  const lower = raw.toLowerCase();
  const name = en.name.toLowerCase();
  if (lower === name) return raw;
  if (lower.startsWith(name + " ")) {
    const rest = raw.slice(en.name.length).trim();
    return rest || raw;
  }
  return raw;
}
