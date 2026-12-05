import type { ReactNode } from "react";

const paths: Record<
  "wave" | "sheet" | "plug" | "right" | "sidebar",
  ReactNode
> = {
  wave: <path d="M2 13h4l3-8 4.5 15 3.2-11 2 4H22" />,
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
      strokeWidth={name === "wave" ? 1.8 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}
