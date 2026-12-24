/**
 * A round flag, drawn. Not the emoji: Windows has no flag emoji and shows the
 * two letters of the country instead, which is what most of our readers would
 * have seen (24/12/2026).
 *
 * The colours are the flag's own, never the tenant's. It is a picture beside a
 * word, so it is hidden from assistive tech: the word carries the name.
 */
import * as React from "react";

export type FlagCode = "fr" | "gb";

function France() {
  return (
    <>
      <rect width="14" height="40" fill="#0055a4" />
      <rect x="13.333" width="13.334" height="40" fill="#fff" />
      <rect x="26.667" width="14" height="40" fill="#ef4135" />
    </>
  );
}

/** The middle square of the Union Flag; the red diagonals keep their half-offset. */
function UnitedKingdom({ clip }: { clip: string }) {
  return (
    <g transform="translate(-10 0)">
      <clipPath id={clip}>
        <path d="M30 20h30v20zv20H0zH0V0zV0h30z" />
      </clipPath>
      <rect width="60" height="40" fill="#012169" />
      <path d="M0 0l60 40M60 0 0 40" stroke="#fff" strokeWidth="8" />
      <path d="M0 0l60 40M60 0 0 40" clipPath={`url(#${clip})`} stroke="#c8102e" strokeWidth="5.3" />
      <path d="M30 0v40M0 20h60" stroke="#fff" strokeWidth="13.3" />
      <path d="M30 0v40M0 20h60" stroke="#c8102e" strokeWidth="8" />
    </g>
  );
}

export function RoundFlag({ code, size = 18, className }: { code: FlagCode; size?: number; className?: string }) {
  // Two of the same flag can be on screen at once, and an SVG id is the page's.
  const id = React.useId().replace(/:/g, "");
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden
      focusable="false"
      data-flag={code}
      className={className}
      style={{ flex: "none" }}
    >
      <clipPath id={`${id}r`}>
        <circle cx="20" cy="20" r="20" />
      </clipPath>
      <g clipPath={`url(#${id}r)`}>{code === "fr" ? <France /> : <UnitedKingdom clip={`${id}u`} />}</g>
      {/* A hairline, or the white of a flag has no edge on a white bar. */}
      <circle cx="20" cy="20" r="19.2" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.6" />
    </svg>
  );
}
