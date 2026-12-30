const colorNames = [
  "primary",
  "text",
  "textSecondary",
  "background",
  "surface",
  "elevated",
  "border",
  "divider",
  "disabled",
  "success",
  "warning",
  "error",
] as const;

export interface PageThemeSnapshot {
  mode: "light" | "dark";
  mobileLayout: boolean;
  colors: Record<(typeof colorNames)[number], string>;
  fontFamily: string;
  fontSize: number;
}

export function isPageThemeSnapshot(
  value: unknown,
): value is PageThemeSnapshot {
  if (!value || typeof value !== "object" || !("colors" in value)) return false;
  const { colors } = value;
  return (
    "mode" in value &&
    (value.mode === "light" || value.mode === "dark") &&
    "mobileLayout" in value &&
    typeof value.mobileLayout === "boolean" &&
    "fontFamily" in value &&
    typeof value.fontFamily === "string" &&
    "fontSize" in value &&
    typeof value.fontSize === "number" &&
    Number.isFinite(value.fontSize) &&
    value.fontSize > 0 &&
    !!colors &&
    typeof colors === "object" &&
    colorNames.every(
      (key) => key in colors && typeof Reflect.get(colors, key) === "string",
    )
  );
}
