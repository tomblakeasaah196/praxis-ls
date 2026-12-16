/**
 * The chat's own avatar: a person's or a group's photo when there is one, else
 * their initials on a colour drawn from their name, the same colour wherever
 * Chat shows them (the conversation list, the header, Group Info).
 */
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/cn";

/* avatar colouring — a fixed per-person palette (pixie parity), not the brand accent */
const AVATAR_COLOURS = [
  "#C9A86C",
  "#7FB069",
  "#5B9BD5",
  "#C0626E",
  "#9B7EDE",
  "#4DB6AC",
  "#E2934D",
  "#D46BA3",
];
function avatarColour(name?: string | null) {
  if (!name) return AVATAR_COLOURS[0];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLOURS[h % AVATAR_COLOURS.length];
}
function initials(name?: string | null) {
  if (!name) return "?";
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase() || "?";
}

const AVATAR_SIZES = {
  sm: "h-8 w-8 text-[11px]",
  md: "h-10 w-10 text-[12px]",
  lg: "h-16 w-16 text-lg",
  xl: "h-28 w-28 text-3xl",
} as const;

/** The user's uploaded profile photo (avatar_ref /media URL) when they
 *  have one, else the hashed-colour initials chip (pixie parity). */
export function ColourAvatar({
  name,
  src,
  size = "md",
  className,
}: {
  name?: string | null;
  src?: string | null;
  size?: keyof typeof AVATAR_SIZES;
  className?: string;
}) {
  if (src) {
    return (
      <img
        src={src}
        alt={name || tr("Profile photo")}
        className={cn("shrink-0 rounded-full object-cover", AVATAR_SIZES[size], className)}
      />
    );
  }
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full font-semibold text-white",
        AVATAR_SIZES[size],
        className,
      )}
      style={{ backgroundColor: avatarColour(name) }}
    >
      {initials(name)}
    </span>
  );
}
