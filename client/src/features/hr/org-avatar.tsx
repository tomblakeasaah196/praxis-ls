/**
 * One person on the Organisation chart: an avatar that names itself on hover and
 * opens a small card on click (owner's decision, 5 Dec 2026).
 *
 * WHY AN AVATAR AND NOT A NAME. A department box that listed every person by
 * name overflowed its own border ("TCHEUGOUE NANA LUC MARCEL" ran into the next
 * box) and repeated the head three times. A round avatar is the same size
 * whatever the name, so a box is as wide as its people and no wider.
 *
 * HOVER IS NOT ENOUGH. The name shows on hover and on keyboard focus (Tooltip),
 * but a phone has neither, so the avatar is also a button: tapping it opens the
 * card, which says everything the tooltip does and more. The button's own
 * accessible name is the person and their post, so a screen reader reads a row of
 * avatars as a list of people, not "button, button, button".
 *
 * THE RING. Every avatar wears one, so a box reads as a row of people at a
 * glance: the head's is the house colour (`ring-primary`, the tenant's own, so it
 * follows the white label) and everyone else's is blue (`ring-brand-blue`, a
 * fixed token the loader never retints). The head is also a size larger, so the
 * distinction is not carried by colour alone, and the tooltip and the card both
 * say "Head".
 *
 * THE CARD. Name, post, whether they are online or when they were last here,
 * their department and manager, matricule, login, and the WORK email and phone.
 * "Message" opens a direct conversation in Smart Comms (offered only to a role
 * that can open it, and only for someone with a login). "Manage" opens the
 * existing sheet, where Change Manager and Change Department live, because the
 * card is for looking and the sheet is for changing.
 *
 * ONE SURFACE AT A TIME. The tooltip and the card hang off the same button, and
 * on a phone they used to open together: a tap opens the card, focus moves, and
 * the tooltip's focus handler opens the name on top of it (5 Dec 2026, "the
 * hover overlaps with the click"). So the tooltip is controlled here. It never
 * opens on a device with no hover (the card says everything it does), never
 * while the card is open, and not for a beat after the card closes, because
 * Radix hands focus back to the avatar then and that focus would reopen it.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverClose } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { lastSeenText } from "@/features/comms/presence";
import { cn } from "@/lib/cn";
import { useMediaQuery } from "@/lib/use-media-query";
import type { OrgPerson } from "@/lib/org-chart-api";

/** How long after the card closes the tooltip stays shut (Radix returns focus). */
const TIP_QUIET_MS = 400;

export type OrgAvatarProps = {
  person: OrgPerson;
  /** Live presence: true / false when known, undefined when it is not (no login,
   *  or the member hides it). Never guessed. */
  online?: boolean;
  /** Heads their department: a larger avatar with a ring. */
  isHead?: boolean;
  department?: string;
  manager?: string;
  directReports?: number;
  /** Search hit, drawn like the boxes' own highlight. */
  hit?: boolean;
  /** Offer Message: the role can open Smart Comms and this person has a login. */
  canMessage?: boolean;
  messaging?: boolean;
  onMessage?: () => void;
  /** Offer Manage (the existing sheet). */
  onManage?: () => void;
  className?: string;
};

export function OrgAvatar({
  person,
  online,
  isHead = false,
  department,
  manager,
  directReports = 0,
  hit = false,
  canMessage = false,
  messaging = false,
  onMessage,
  onManage,
  className,
}: OrgAvatarProps) {
  const label = person.job_title ? `${person.full_name}, ${person.job_title}` : person.full_name;
  const seen = online === false ? lastSeenText(person.last_seen_at) : "";
  const presence = online ? tr("Online now") : seen;
  const phone = person.phone_mobile || person.phone_desk || null;

  // No hover (a phone or tablet): the tooltip never opens, the card is the way in.
  const noHover = useMediaQuery("(hover: none)", false);
  const [cardOpen, setCardOpen] = React.useState(false);
  const [tipOpen, setTipOpen] = React.useState(false);
  const tipQuietUntil = React.useRef(0);

  const onCardOpenChange = (next: boolean) => {
    setCardOpen(next);
    if (next) setTipOpen(false);
    else tipQuietUntil.current = Date.now() + TIP_QUIET_MS;
  };
  const onTipOpenChange = (next: boolean) => {
    if (next && (noHover || cardOpen || Date.now() < tipQuietUntil.current)) return;
    setTipOpen(next);
  };

  return (
    <Tooltip
      open={tipOpen && !cardOpen && !noHover}
      onOpenChange={onTipOpenChange}
      content={
        <span className="block text-left">
          <span className="block font-medium">{person.full_name}</span>
          {person.job_title && <span className="block text-muted-foreground">{person.job_title}</span>}
          {isHead && <span className="block text-primary-ink">{tr("Head")}</span>}
        </span>
      }
    >
      <span className={cn("inline-flex", className)}>
        <Popover
          label={person.full_name}
          align="center"
          className="w-72"
          open={cardOpen}
          onOpenChange={onCardOpenChange}
          trigger={
            <button
              type="button"
              aria-label={label}
              className={cn(
                "relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
                hit && "ring-2 ring-ring",
              )}
            >
              <Avatar
                name={person.full_name}
                src={person.avatar_ref}
                className={cn(
                  "ring-2 ring-offset-2 ring-offset-card",
                  isHead ? "h-10 w-10 ring-primary" : "h-9 w-9 ring-brand-blue",
                )}
              />
              {person.has_account && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-card",
                    online ? "bg-[rgb(var(--ok))]" : "bg-[rgb(var(--ink-3))]",
                  )}
                />
              )}
            </button>
          }
        >
          <div className="space-y-3 p-3 text-left">
            <div className="flex items-center gap-3">
              <Avatar name={person.full_name} src={person.avatar_ref} className="h-12 w-12 text-label" />
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold">{person.full_name}</p>
                {person.job_title && <p className="break-words text-xs text-muted-foreground">{person.job_title}</p>}
                {presence && (
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      aria-hidden
                      className={cn("h-2 w-2 rounded-full", online ? "bg-[rgb(var(--ok))]" : "bg-[rgb(var(--ink-3))]")}
                    />
                    {presence}
                  </p>
                )}
              </div>
            </div>

            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted-foreground">{tr("Department")}</dt>
              <dd className="break-words">{department || tr("No Department")}</dd>
              <dt className="text-muted-foreground">{tr("Manager")}</dt>
              <dd className="break-words">{manager || tr("No Manager")}</dd>
              <dt className="text-muted-foreground">{tr("Direct Reports")}</dt>
              <dd>{directReports}</dd>
              <dt className="text-muted-foreground">{tr("Matricule")}</dt>
              <dd>{person.staff_no || tr("Not recorded")}</dd>
              <dt className="text-muted-foreground">{tr("Login")}</dt>
              <dd>{person.has_account ? tr("Has a login") : tr("No login yet")}</dd>
              {person.email && (
                <>
                  <dt className="text-muted-foreground">{tr("Email")}</dt>
                  <dd className="min-w-0 break-all">
                    <a className="text-primary-ink hover:underline" href={`mailto:${person.email}`}>
                      {person.email}
                    </a>
                  </dd>
                </>
              )}
              {phone && (
                <>
                  <dt className="text-muted-foreground">{tr("Phone")}</dt>
                  <dd>
                    <a className="text-primary-ink hover:underline" href={`tel:${phone.replace(/\s+/g, "")}`}>
                      {phone}
                    </a>
                  </dd>
                </>
              )}
            </dl>

            {(canMessage || onManage) && (
              <div className="flex flex-wrap gap-2">
                {canMessage && onMessage && (
                  <Button
                    size="sm"
                    loading={messaging}
                    onClick={onMessage}
                    aria-label={tv("Message {{name}}", { name: person.full_name })}
                  >
                    {tr("Message")}
                  </Button>
                )}
                {onManage && (
                  <PopoverClose asChild>
                    <Button variant="outline" size="sm" onClick={onManage}>
                      {tr("Manage")}
                    </Button>
                  </PopoverClose>
                )}
              </div>
            )}
          </div>
        </Popover>
      </span>
    </Tooltip>
  );
}
