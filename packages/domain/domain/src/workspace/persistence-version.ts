/** Only builds before the 1.0.0 release may discard historical data. */
export function discardLegacyStorage(version?: string): boolean {
  if (version === undefined) return false;
  return /^0\.\d+\.\d+(?:[-+].*)?$/.test(version) || /^1\.0\.0-/.test(version);
}

/** Recognize the historical numbered workspace formats without reading their contents. */
export function isLegacyWorkspace(value: unknown): boolean {
  if (
    typeof value !== "object" ||
    value === null ||
    !("schemaVersion" in value)
  )
    return false;
  const version = value.schemaVersion;
  return (
    typeof version === "number" &&
    Number.isInteger(version) &&
    version >= 1 &&
    version <= 11
  );
}

export function isLegacyWorkspaceText(text: string): boolean {
  try {
    return isLegacyWorkspace(JSON.parse(text));
  } catch {
    return false;
  }
}
