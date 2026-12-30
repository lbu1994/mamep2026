import { isCoreSheetType, type SheetType } from "@mamep2026/domain";
import type { ReactNode } from "react";

const paths: Record<
  "holding-register" | "input-register" | "coil" | "discrete-input" | "sheet" | "plug" | "right" | "sidebar",
  ReactNode
> = {
  "holding-register": <path d="M4 4h16v6H4zM4 14h16v6H4zM7 7h1m-1 10h1" />,
  "input-register": <path d="M3 5h18v14H3zM12 8v8m-3-3 3 3 3-3" />,
  coil: <path d="M2 16h4V7h6v9h6V7h4" />,
  "discrete-input": <path d="M7 6h10a6 6 0 0 1 0 12H7A6 6 0 0 1 7 6ZM7 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" />,
  sheet: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M3 9h18M9 9v11" />
    </>
  ),
  plug: <path d="M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0ZM12 17v4" />,
  right: <path d="m9 5 7 7-7 7" />,
  sidebar: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9 4v16" />
    </>
  ),
};

/** 与 AppIcon.svg 的白色前景一致。底色由侧栏的主题变量提供。 */
export function BrandGlyph() {
  return (
    <svg aria-hidden="true" viewBox="134 130 244 252" preserveAspectRatio="none" fill="none" stroke="#FFFFFF">
      <path
        transform="translate(25.6 22.55) scale(.9)"
        d="M176 229 H207 L229 166 L270 285 L298 199 L312 229 H336"
        strokeWidth="16"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M135 314 H377 M216 314 V381 M296 314 V381" strokeWidth="4" strokeOpacity=".44" />
      <path d="M164 347 h26 M243 347 h26 M322 347 h26" strokeWidth="11" strokeLinecap="round" />
    </svg>
  );
}

export function SidebarGlyph({
  name,
  className,
}: {
  name: keyof typeof paths;
  className?: string;
}) {
  return (
    <svg
      className={className}
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

export function SheetGlyph({ type }: { type: SheetType }) {
  const name = isCoreSheetType(type) ? type : "sheet";
  return <SidebarGlyph name={name} className="sheet-item__glyph" />;
}
