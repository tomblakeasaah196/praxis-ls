/** The glyphs of My Notes, drawn as the shell's quick-action glyphs are. */
import * as React from "react";

type P = React.SVGProps<SVGSVGElement>;
const s = (p: P) => ({
  viewBox: "0 0 24 24",
  width: 18,
  height: 18,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  ...p,
});

export const StarIcon = ({ filled = false, ...p }: P & { filled?: boolean }) => (
  <svg {...s(p)} fill={filled ? "currentColor" : "none"}>
    <path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />
  </svg>
);
export const TickBoxIcon = (p: P) => (
  <svg {...s(p)}>
    <rect x="4" y="4" width="16" height="16" rx="3.5" />
    <path d="M8.2 12.2l2.6 2.6 5-5.4" />
  </svg>
);
export const BulletsIcon = (p: P) => (
  <svg {...s(p)}>
    <path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20" />
    <path d="M4.6 6.5h.01M4.6 12h.01M4.6 17.5h.01" strokeWidth={2.8} />
  </svg>
);
export const HeadingIcon = (p: P) => (
  <svg {...s(p)}>
    <path d="M6.5 5v14M17.5 5v14M6.5 12h11" />
  </svg>
);
export const BoldIcon = (p: P) => (
  <svg {...s(p)} strokeWidth={2.2}>
    <path d="M7.5 5h5.3a3.4 3.4 0 010 6.8H7.5zM7.5 11.8h6a3.6 3.6 0 010 7.2h-6z" />
  </svg>
);
export const HighlightIcon = (p: P) => (
  <svg {...s(p)}>
    <path d="M8.5 13.5l7.8-8.3a1.9 1.9 0 012.8 2.6L11 15.8z" />
    <path d="M8.5 13.5L6.8 17l4.2-1.2M4 20.5h16" />
  </svg>
);
export const LinkIcon = (p: P) => (
  <svg {...s(p)}>
    <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1" />
    <path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" />
  </svg>
);
