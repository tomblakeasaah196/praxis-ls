/** Minimal inline icons (no dependency) — stroke inherits currentColor. */
import * as React from "react";

type P = React.SVGProps<SVGSVGElement>;
const base = (p: P) => ({
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  ...p,
});

/** Disclosure chevron (points down; rotate with a class for open state).
 *  Promoted here from `app/layout/app-shell.tsx:194`, one of the 26 icons that
 *  file defines inline against this shared set's 20 (F6). */
export const ChevronIcon = (p: P) => (
  <svg {...base(p)} width={p.width ?? 14} height={p.height ?? 14}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const MailIcon = (p: P) => (
  <svg {...base(p)}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3 7 9 6 9-6" />
  </svg>
);
export const LockIcon = (p: P) => (
  <svg {...base(p)}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);
/** The shackle is open: press it to open what is locked. */
export const UnlockIcon = (p: P) => (
  <svg {...base(p)}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 7.5-2" />
  </svg>
);
export const EyeIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
export const EyeOffIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 8 10 8a18 18 0 0 1-2.16 3.19M6.6 6.6A18 18 0 0 0 2 12s3.5 7 10 7a9.1 9.1 0 0 0 3.4-.6" />
    <path d="m3 3 18 18" />
  </svg>
);
export const ArrowRightIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M5 12h14" />
    <path d="m13 6 6 6-6 6" />
  </svg>
);
export const ArrowLeftIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M19 12H5" />
    <path d="m11 18-6-6 6-6" />
  </svg>
);
export const InfoIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v6" />
    <path d="M12 7.25h.01" />
  </svg>
);
export const SunIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);
export const MoonIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
  </svg>
);
export const MonitorIcon = (p: P) => (
  <svg {...base(p)}>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </svg>
);
export const XIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const KeyIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="m10.7 12.3 8.3-8.3M16 5l3 3M14 7l2 2" />
  </svg>
);
export const HashIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />
  </svg>
);
export const CheckIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M20 6 9 17l-5-5" />
  </svg>
);
export const ShieldIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3Z" />
  </svg>
);
export const PlusIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
/** One more person: somebody is added to a call. */
export const AddPersonIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="9" cy="8" r="4" />
    <path d="M2 20c0-3.6 3-6 7-6 1.6 0 3 .4 4.2 1M18 13v6M15 16h6" />
  </svg>
);
export const SearchIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m21 21-4.3-4.3" />
  </svg>
);
export const FilterIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M3 5h18l-7 8v6l-4-2v-4L3 5Z" />
  </svg>
);
export const FlagIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M5 21V4c3-2 6 1.5 9 .5 2-.7 3.5-.9 5-.5v9c-1.5-.4-3-.2-5 .5-3 1-6-2.5-9-.5" />
  </svg>
);
export const PrinterIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M7 8V3h10v5" />
    <path d="M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
    <path d="M7 14h10v7H7z" />
  </svg>
);
export const DownloadIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 3v12m0 0 4-4m-4 4-4-4M4 19h16" />
  </svg>
);
export const TrashIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7" />
  </svg>
);
export const PencilIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 20h4L18.5 9.5a2.12 2.12 0 0 0-3-3L5 17v3Z" />
  </svg>
);
/** A pencil and a tick: "your writing, corrected" (Clean Up in a chat). The
 *  plain pencil above is Edit everywhere, so the two must not look alike. */
export const PencilCheckIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M14 4.6a2.12 2.12 0 0 1 3 3L7.5 17.1 3.5 18l.9-4L14 4.6Z" />
    <path d="m13.5 18.5 2.75 2.75L21.5 16" />
  </svg>
);
/** A pen over a signed line: "sign this", as on a payslip's Confirm Receipt. */
export const SignatureIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M14 4.5a2.12 2.12 0 0 1 3 3L9 15.5H6v-3l8-8Z" />
    <path d="M3 20c2-1.5 3.5-1.5 4.5 0s2.5 1.5 4 0 3-1.5 4.5 0 2.5 1 5 0" />
  </svg>
);
/**
 * Overflow — three dots, horizontally.
 *
 * The one glyph that needs no label: every phone OS and every mail client uses
 * it, and it is what `<MoreMenu>` opens. Added here rather than reusing
 * `app/layout/nav-icons.tsx`'s copy because that file is the shell's own set
 * and a `components/ui` primitive reaching up into `app/layout` inverts the
 * dependency the tree is built on — the reason both files have a `ChevronIcon`
 * and neither imports the other's.
 */
export const MoreIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="5" cy="12" r="1.4" />
    <circle cx="12" cy="12" r="1.4" />
    <circle cx="19" cy="12" r="1.4" />
  </svg>
);
/** A paint palette — the "chat appearance" (wallpaper + accent) control. */
export const PaletteIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 3a9 9 0 1 0 0 18 2.4 2.4 0 0 0 2.4-2.4c0-.63-.24-1.2-.63-1.62-.38-.42-.63-.99-.63-1.62a2 2 0 0 1 2-2H17a4 4 0 0 0 4-4c0-3.87-4.03-6.34-9-6.34z" />
    <circle cx="7.5" cy="10.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="16.5" cy="10.5" r="1" fill="currentColor" stroke="none" />
  </svg>
);
/** Three VERTICAL dots — the WhatsApp-style overflow / kebab menu trigger. */
export const MoreVerticalIcon = (p: P) => (
  <svg {...base(p)} fill="currentColor" stroke="none">
    <circle cx="12" cy="5" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="12" cy="19" r="1.6" />
  </svg>
);
export const RefreshIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M21 12a9 9 0 1 1-3-6.7L21 8m0-5v5h-5" />
  </svg>
);
export const SendIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z" />
  </svg>
);
export const CalendarIcon = (p: P) => (
  <svg {...base(p)}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 9h18M8 3v4M16 3v4" />
  </svg>
);
export const UploadIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 15V3m0 0 4 4m-4-4-4 4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
  </svg>
);
/** Clipboard — the glyph on the paste-a-screenshot option, so a paste target
 *  is not carried by the word "paste" alone for users scanning the screen. */
export const ClipboardIcon = (p: P) => (
  <svg {...base(p)}>
    <rect x="8" y="2" width="8" height="4" rx="1" />
    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
  </svg>
);
/** Dictation. The mic is the one control in the app a user has met before —
 *  the legacy discovery modal uses exactly this glyph — so it carries its own
 *  meaning without a label beside it. */
export const MicIcon = (p: P) => (
  <svg {...base(p)}>
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" />
  </svg>
);
/** A photo — the chat composer's "photo or document" (client portal PR 3). */
export const ImageIcon = (p: P) => (
  <svg {...base(p)}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="9" cy="10" r="2" />
    <path d="m21 16-5-5-9 9" />
  </svg>
);
/** A map pin — share a location. */
export const MapPinIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </svg>
);
/** A face — insert an emoji. */
export const SmileIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 14s1.5 2.5 4 2.5 4-2.5 4-2.5M9 9.5h.01M15 9.5h.01" />
  </svg>
);
/** A bolt — quick replies. */
export const ZapIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
  </svg>
);
/** A struck-through microphone — muted. */
export const MicOffIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M9 9v2a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6" />
    <path d="M5 11a7 7 0 0 0 11.95 4.95M19 11a7 7 0 0 1-.36 2.2M12 18v4M8 22h8M2 2l20 20" />
  </svg>
);
/*
 * THE THREE WINDOW CONTROLS, one set for every panel: Chat and Mail, Praxis AI,
 * Help and a call (the tenant's CEO, 24/12/2026). A dash, a rounded square and a
 * cross, the shapes a computer's own windows use, in a finer line than the other
 * icons. Before, minimise and enlarge were two pairs of crossing arrows that
 * could not be told apart at this size.
 */
const fine = (p: P) => base({ strokeWidth: 1.5, ...p });
/** Shrink to a docked bar. */
export const MinimizeIcon = (p: P) => (
  <svg {...fine(p)}>
    <path d="M5 12h14" />
  </svg>
);
/** Open in full: the full page, the full call screen, or the panel from its bar. */
export const ExpandIcon = (p: P) => (
  <svg {...fine(p)}>
    <rect x="5" y="5" width="14" height="14" rx="3.2" />
  </svg>
);
/** Close a panel. `XIcon` is the same cross in the ordinary weight, for the rest. */
export const PanelCloseIcon = (p: P) => (
  <svg {...fine(p)}>
    <path d="m5.8 5.8 12.4 12.4M18.2 5.8 5.8 18.2" />
  </svg>
);
/** Phone handset — the dial affordance on a DIRECT conversation. */
export const PhoneIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z" />
  </svg>
);
/** A sound wave held to a band — the call's noise filter. */
export const NoiseFilterIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2" />
  </svg>
);
/** A loudspeaker — where a call's sound plays. */
export const SpeakerIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M11 5 6 9H3v6h3l5 4V5Z" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />
  </svg>
);
/** Hang-up — the same handset rotated 135°, the universal "end call" answer. */
export const PhoneDownIcon = (p: P) => (
  <svg {...base(p)} style={{ transform: "rotate(135deg)", ...p.style }}>
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z" />
  </svg>
);
/** Two bars — a call on hold. */
export const PauseIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M9 5v14M15 5v14" />
  </svg>
);
/** One up, one down — go to the other of two calls. */
export const SwapCallsIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M7 20V4M3 8l4-4 4 4M17 4v16M21 16l-4 4-4-4" />
  </svg>
);
/** A handset with an arrow coming in — go on with a call on this device. */
export const PhoneHereIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M21 3l-6 6M15 4v5h5" />
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z" />
  </svg>
);
/** Stop — a filled square, deliberately not another mic. A recording control
 *  that changes only its colour is one people press twice. */
export const StopIcon = (p: P) => (
  <svg {...base(p)} fill="currentColor" stroke="none">
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </svg>
);

/** The tenant brand glyph — a soft "X" mark echoing the hub logo. Uses currentColor. */
export const BrandGlyph = (p: P) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden
    width={22}
    height={22}
    {...p}
  >
    <path
      d="M5 4c3 1.8 5 4.4 7 8 2-3.6 4-6.2 7-8-1.8 3-2.8 5.7-3 8 .2 2.3 1.2 5 3 8-3-1.8-5-4.4-7-8-2 3.6-4 6.2-7 8 1.8-3 2.8-5.7 3-8-.2-2.3-1.2-5-3-8Z"
      fill="currentColor"
    />
  </svg>
);

/** Warning triangle — the glyph on destructive confirmations, so the message
 *  is not carried by colour alone (WCAG §1.4.1). */
export const AlertTriangleIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </svg>
);

/* ── Mail actions ───────────────────────────────────────────────────────────
 * Added with the mobile mail pass (27 Nov 2026), where the conversation strip
 * and the composer footer went from labelled buttons to icons so each fits on
 * one row of a phone. Every one of them is drawn inside a button that carries
 * its own `aria-label` and `title`: the glyph is never the only name. */

/** Reply: an arrow turning back. */
export const ReplyIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M9 17 4 12l5-5" />
    <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
  </svg>
);
/** Forward: the reply arrow, mirrored. */
export const ForwardIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="m15 17 5-5-5-5" />
    <path d="M4 18v-2a4 4 0 0 1 4-4h12" />
  </svg>
);
/** Archive: a box with a lid. */
export const ArchiveIcon = (p: P) => (
  <svg {...base(p)}>
    <rect x="3" y="4" width="18" height="4" rx="1" />
    <path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" />
    <path d="M10 12h4" />
  </svg>
);
/** An opened envelope: "mark as read". */
export const MailOpenIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M3 10v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-9" />
    <path d="m3 10 9-7 9 7" />
    <path d="m3 10 9 6 9-6" />
  </svg>
);
/** The assistant's mark, wherever a control asks the AI to do something. */
export const SparklesIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
    <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
  </svg>
);
/** Attach a file. */
export const PaperclipIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7" />
  </svg>
);
/** A clock: "later". */
export const ClockIcon = (p: P) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);
